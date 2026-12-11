"use client";

import { useState, useEffect, useRef } from "react";
import { AUDIO_FORMAT_HELP, audioExtension, audioStorageType, audioUploadError } from "@/lib/rendering/upload";
import { submitAndConfirm, SubmissionUnconfirmedError } from "@/lib/rendering/submission-response";
import { makeClipFile } from "@/lib/rendering/clip-audio";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

import { NeonCaptionPreview } from "@/components/NeonCaptionPreview";
import { creditCost, isNeonStyle } from "@/lib/rendering/neon-captions";

const CAPTION_STYLES = [
  { id: "bold-overlay", label: "Bold", desc: "Big white centered text", preview: { text: "WORDS", glow: false, bottom: false, yellow: false } },
  { id: "word-highlight", label: "Highlight", desc: "Text with subtle background", preview: { text: "WORDS", highlight: true, glow: false, bottom: false, yellow: false } },
  { id: "frosted", label: "Frosted", desc: "White text with glow effect", preview: { text: "WORDS", glow: true, bottom: false, yellow: false } },
  { id: "minimal", label: "Minimal", desc: "Small clean text at bottom", preview: { text: "words", glow: false, bottom: true, yellow: false } },
  { id: "karaoke", label: "Karaoke", desc: "Yellow text with white stroke", preview: { text: "WORDS", glow: false, bottom: false, yellow: true } },
];

CAPTION_STYLES.push(
  { id: "clean-neon", label: "Clean Neon", desc: "Bold single words with soft fades and cyan glow", preview: { text: "Late", glow: true, bottom: false, yellow: false } },
  { id: "pixel-neon", label: "Pixel Neon", desc: "Single-word game lettering with soft fades", preview: { text: "LATE", glow: true, bottom: false, yellow: false } },
);

const PLAN_ORDER = ["free", "starter", "pro", "business", "studio"];

export default function UploadPage() {
  const router = useRouter();
  const [step, setStep] = useState<"upload" | "template" | "caption">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<any>(null);
  const [selectedCaption, setSelectedCaption] = useState("bold-overlay");
  const [loading, setLoading] = useState(false);
  const [submissionUnconfirmed, setSubmissionUnconfirmed] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const submittingRef = useRef(false);
  const [userPlan, setUserPlan] = useState("");
  const [userCredits, setUserCredits] = useState<number | null>(null);
  const [accountError, setAccountError] = useState("");
  const [clipEnabled, setClipEnabled] = useState(false);
  const [clipStart, setClipStart] = useState("0");
  const [clipEnd, setClipEnd] = useState("30");

  useEffect(() => {
    if (error) {
      errorRef.current?.focus({ preventScroll: true });
      errorRef.current?.scrollIntoView({ block: "center" });
    }
  }, [error]);

  async function loadAccount() {
    setAccountError("");
    try {
      const supabase = createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Your session could not be verified. Sign in again or retry.");
      const { data: profile, error: profileError } = await supabase.from("profiles").select("plan, credits").eq("id", user.id).single();
      if (profileError || !profile || !PLAN_ORDER.includes(profile.plan) ||
          !Number.isFinite(profile.credits) || profile.credits < 0) {
        throw new Error("Could not load your plan and credit balance. Retry before creating a video.");
      }
      const { data: tmpl, error: templateError } = await supabase.from("templates").select("*").eq("active", true).order("sort_order");
      if (templateError || !Array.isArray(tmpl)) throw new Error("Could not load video templates. Please retry.");
      setUserPlan(profile.plan);
      setUserCredits(profile.credits);
      setTemplates(tmpl);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Could not load your account. Please retry.");
    }
  }

  useEffect(() => { void loadAccount(); }, []);

  function canUseTemplate(templatePlan: string) {
    return userCredits !== null && PLAN_ORDER.includes(templatePlan) &&
      PLAN_ORDER.indexOf(userPlan) >= PLAN_ORDER.indexOf(templatePlan);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const problem = audioUploadError(f);
    // The File lives in state; clear the picker so choosing the same file again fires onChange.
    e.currentTarget.value = "";
    setFile(problem ? null : f);
    setError(problem ?? "");
  }

  function handleUploadNext(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      if (!error) setError("Choose an audio file before continuing.");
      return;
    }
    if (!title.trim() || title.trim().length > 300 || artist.length > 300) {
      setError("Enter a title of 1–300 characters and an artist name up to 300 characters.");
      return;
    }
    setError("");
    setStep("template");
  }

  async function handleSubmit() {
    if (!file || !selectedTemplate || submittingRef.current || userCredits === null || accountError) return;
    if (!title.trim() || title.trim().length > 300 || artist.length > 300) {
      setError("Enter a title of 1–300 characters and an artist name up to 300 characters.");
      return;
    }
    const problem = audioUploadError(file);
    if (problem) {
      setError(problem);
      return;
    }
    const required = creditCost(userPlan, selectedTemplate.background_type, selectedCaption);
    if (userCredits < required) {
      setError("Your displayed balance is too low for this video. Refresh your account balance or top up before trying again.");
      void loadAccount();
      return;
    }
    submittingRef.current = true;
    setLoading(true);
    setError("");

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not logged in");

      const uploadFile = clipEnabled ? await makeClipFile(file, {
        startMs: clipStart.trim() ? Math.round(Number(clipStart) * 1000) : NaN,
        endMs: clipEnd.trim() ? Math.round(Number(clipEnd) * 1000) : NaN,
      }) : file;
      const outputProblem = audioUploadError(uploadFile);
      if (outputProblem) throw new Error(outputProblem);
      const ext = audioExtension(uploadFile.name);
      const contentType = audioStorageType(uploadFile);
      if (!contentType || !ext) throw new Error("Could not identify the audio format.");
      const filePath = `${user.id}/${crypto.randomUUID()}.${ext}`;
      // Storage puts Blobs in multipart uploads, using the Blob's own media type.
      const uploadBody = uploadFile.type === contentType ? uploadFile : uploadFile.slice(0, uploadFile.size, contentType);

      const { error: uploadError } = await supabase.storage.from("uploads").upload(filePath, uploadBody, { contentType });
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from("uploads").getPublicUrl(filePath);

      const { data: video, error: dbError } = await supabase
        .from("videos")
        .insert({
          user_id: user.id,
          title,
          artist,
          cap_style: selectedCaption,
          clip_style: selectedTemplate.background_type,
          template: selectedTemplate.id,
          status: "pending",
        })
        .select()
        .single();
      if (dbError) throw dbError;

      await submitAndConfirm(fetch, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: video.id,
          fileUrl: urlData.publicUrl,
          title,
          artist,
          captionStyle: selectedCaption,
          templateId: selectedTemplate.id,
          userId: user.id,
        }),
      });

      router.push("/dashboard");
    } catch (err: unknown) {
      setLoading(false);
      if (err instanceof SubmissionUnconfirmedError) {
        setSubmissionUnconfirmed(true);
        setError("We could not confirm the response. Your video may already be processing. Check your dashboard before creating another video.");
        // Keep this attempt locked: another upload would create another billable job.
      } else {
        setError(err instanceof Error ? err.message : "Something went wrong");
        submittingRef.current = false;
      }
    }
  }

  const steps = ["upload", "template", "caption"];
  const stepIndex = steps.indexOf(step);

  return (
    <main style={{
      minHeight: "100vh",
      background: "linear-gradient(160deg, #1a0508 0%, #150305 40%, #1a0609 100%)",
      fontFamily: "'Georgia', 'Times New Roman', serif",
      color: "#f5f0eb",
      position: "relative",
      overflow: "hidden",
    }}>
      <style>{`
        @keyframes wave0 { from { height: 8px; } to { height: 40px; } }
        @keyframes wave1 { from { height: 12px; } to { height: 80px; } }
        @keyframes wave2 { from { height: 6px; } to { height: 55px; } }
        @keyframes wave3 { from { height: 10px; } to { height: 100px; } }
        @keyframes wave4 { from { height: 8px; } to { height: 65px; } }
        @keyframes wave5 { from { height: 15px; } to { height: 45px; } }
        @keyframes wave6 { from { height: 5px; } to { height: 90px; } }
        @keyframes wave7 { from { height: 10px; } to { height: 70px; } }
        input::placeholder { color: rgba(245,240,235,0.2); }
        input:focus { border-color: rgba(200,16,46,0.4) !important; outline: none; }
      `}</style>

      <div style={{ position: "fixed", top: "30%", left: "50%", transform: "translateX(-50%)", width: "80vw", height: "60vh", background: "radial-gradient(ellipse at center, rgba(139,0,20,0.1) 0%, transparent 70%)", pointerEvents: "none", zIndex: 0 }} />

      <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, height: "160px", pointerEvents: "none", zIndex: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", gap: "3px", padding: "0 2rem", opacity: 0.08 }}>
        {Array.from({ length: 80 }).map((_, i) => (
          <div key={i} style={{ flex: 1, background: "#c8102e", borderRadius: "2px 2px 0 0", animation: `wave${i % 8} ${1.5 + (i % 5) * 0.3}s ease-in-out infinite alternate`, animationDelay: `${(i % 7) * 0.15}s` }} />
        ))}
      </div>

      <nav style={{ borderBottom: "1px solid rgba(200,16,46,0.12)", padding: "1.25rem 3rem", display: "flex", alignItems: "center", justifyContent: "space-between", background: "rgba(13,3,5,0.75)", backdropFilter: "blur(16px)", position: "sticky", top: 0, zIndex: 50 }}>
        <span style={{ fontSize: "1.4rem", fontWeight: "700", letterSpacing: "0.12em", color: "#c8102e", textTransform: "uppercase" }}>W∆LVR</span>
        <button onClick={() => router.push("/dashboard")} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.08)", color: "rgba(245,240,235,0.45)", padding: "0.6rem 1.5rem", fontSize: "0.75rem", letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer" }}>← Back</button>
      </nav>

      <div style={{ padding: "4rem 3rem", maxWidth: "860px", margin: "0 auto", position: "relative", zIndex: 10 }}>

        <div style={{ marginBottom: "3rem" }}>
          <p style={{ fontSize: "0.7rem", letterSpacing: "0.3em", textTransform: "uppercase", color: "#c8102e", marginBottom: "0.75rem" }}>Step {stepIndex + 1} of 3</p>
          <h1 style={{ fontSize: "clamp(1.8rem, 4vw, 2.8rem)", fontWeight: "700", color: "#f5f0eb", letterSpacing: "-0.02em", lineHeight: "1.1" }}>
            {step === "upload" && "Upload Your Song"}
            {step === "template" && "Pick a Template"}
            {step === "caption" && "Choose Caption Style"}
          </h1>
          <p style={{ color: "rgba(245,240,235,0.35)", marginTop: "0.75rem", fontSize: "0.9rem" }}>
            {step === "upload" && "Drop your track and tell us the song details."}
            {step === "template" && "Each template is a proven viral format. Pick the one that fits your song."}
            {step === "caption" && "Pick how your lyrics appear on screen."}
          </p>
        </div>
        <p style={{ fontSize: "0.75rem", color: "rgba(245,240,235,0.3)", textAlign: "right" }}>
                  Your balance: <span style={{ color: "#f5f0eb" }}>{userCredits === null ? (accountError ? "Unavailable" : "Loading…") : userCredits + " credits"}</span>
                </p>
        <div style={{ display: "flex", gap: "6px", marginBottom: "3rem" }}>
          {steps.map((s, i) => (
            <div key={s} style={{ flex: 1, height: "2px", background: i <= stepIndex ? "#c8102e" : "rgba(255,255,255,0.08)", transition: "background 0.3s" }} />
          ))}
        </div>

        {accountError && <div role="alert"><p>{accountError}</p><button type="button" onClick={loadAccount}>Retry account loading</button></div>}
        {error && <p ref={errorRef} tabIndex={-1} role="alert" style={{ color: "#f5b2bc", fontSize: "0.85rem", marginBottom: "1rem" }}>{error}</p>}

        {/* Step 1 — Upload */}
        {step === "upload" && (
          <form onSubmit={handleUploadNext} style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
            <div>
              <label style={{ fontSize: "0.7rem", letterSpacing: "0.2em", textTransform: "uppercase", color: "rgba(245,240,235,0.4)", display: "block", marginBottom: "0.75rem" }}>Song File</label>
              <div style={{ border: `2px dashed ${file ? "#c8102e" : "rgba(200,16,46,0.2)"}`, borderRadius: "4px", padding: "3rem 2rem", textAlign: "center", background: "rgba(13,3,5,0.4)", backdropFilter: "blur(8px)", cursor: "pointer", transition: "all 0.2s" }}>
                <input type="file" accept=".mp3,.mp4,.wav,.m4a" onChange={handleFileChange} id="file-input" style={{ display: "none" }} />
                <label htmlFor="file-input" style={{ cursor: "pointer", display: "block" }}>
                  {file ? (
                    <p style={{ color: "#c8102e", fontSize: "0.9rem" }}>{file.name}</p>
                  ) : (
                    <>
                      <p style={{ color: "rgba(245,240,235,0.4)", marginBottom: "0.5rem", fontSize: "0.9rem" }}>Choose {AUDIO_FORMAT_HELP} (up to 25 MB)</p>
                      <p style={{ color: "rgba(245,240,235,0.2)", fontSize: "0.75rem", letterSpacing: "0.1em", textTransform: "uppercase" }}>or click to browse</p>
                    </>
                  )}
                </label>
              </div>
            </div>

            {file && (
              <fieldset>
                <legend>Clip</legend>
                <label><input type="checkbox" checked={clipEnabled} onChange={e => setClipEnabled(e.target.checked)} /> Render one 20–35 second section</label>
                {clipEnabled && <div>
                  <label>Start (seconds) <input type="number" min="0" step="0.001" required value={clipStart} onChange={e => setClipStart(e.target.value)} /></label>{" "}
                  <label>End (seconds) <input type="number" min="20" step="0.001" required value={clipEnd} onChange={e => setClipEnd(e.target.value)} /></label>
                  <p>Only this section will be uploaded and rendered.</p>
                </div>}
              </fieldset>
            )}

            <div>
              <label style={{ fontSize: "0.7rem", letterSpacing: "0.2em", textTransform: "uppercase", color: "rgba(245,240,235,0.4)", display: "block", marginBottom: "0.75rem" }}>Song Title</label>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. Lose Yourself" style={{ width: "100%", padding: "1rem 1.25rem", background: "rgba(13,3,5,0.5)", border: "1px solid rgba(200,16,46,0.15)", color: "#f5f0eb", fontSize: "1rem", fontFamily: "'Georgia', serif", outline: "none", boxSizing: "border-box" }} />
            </div>

            <div>
              <label style={{ fontSize: "0.7rem", letterSpacing: "0.2em", textTransform: "uppercase", color: "rgba(245,240,235,0.4)", display: "block", marginBottom: "0.75rem" }}>Artist Name</label>
              <input type="text" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="e.g. Eminem" style={{ width: "100%", padding: "1rem 1.25rem", background: "rgba(13,3,5,0.5)", border: "1px solid rgba(200,16,46,0.15)", color: "#f5f0eb", fontSize: "1rem", fontFamily: "'Georgia', serif", outline: "none", boxSizing: "border-box" }} />
            </div>

            <button type="submit" style={{ padding: "1rem", background: "#8b0014", color: "#f5f0eb", border: "1px solid rgba(200,16,46,0.6)", fontSize: "0.8rem", letterSpacing: "0.2em", textTransform: "uppercase", cursor: "pointer", marginTop: "0.5rem", fontFamily: "'Georgia', serif" }}>
              Next — Pick Template →
            </button>
          </form>
        )}

        {/* Step 2 — Template */}
        {step === "template" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "1px", background: "rgba(200,16,46,0.08)", border: "1px solid rgba(200,16,46,0.08)" }}>
              {templates.map((tmpl) => {
                const unlocked = canUseTemplate(tmpl.plan_required);
                const isSelected = selectedTemplate?.id === tmpl.id;
                const colors = tmpl.color_scheme?.colors ?? ["#111"];

                return (
                  <button
                    key={tmpl.id}
                    onClick={() => unlocked && setSelectedTemplate(tmpl)}
                    style={{
                      padding: "0",
                      background: isSelected ? "rgba(139,0,20,0.25)" : "rgba(13,3,5,0.5)",
                      border: "none",
                      borderLeft: isSelected ? "2px solid #c8102e" : "2px solid transparent",
                      textAlign: "left",
                      cursor: unlocked ? "pointer" : "not-allowed",
                      transition: "all 0.2s",
                      overflow: "hidden",
                      opacity: unlocked ? 1 : 0.4,
                      position: "relative",
                    }}
                    onMouseEnter={(e) => { if (unlocked && !isSelected) (e.currentTarget as HTMLElement).style.background = "rgba(139,0,20,0.1)"; }}
                    onMouseLeave={(e) => { if (!isSelected) (e.currentTarget as HTMLElement).style.background = "rgba(13,3,5,0.5)"; }}
                  >
                    {/* Preview */}
                    <div style={{
                      width: "100%",
                      height: "110px",
                      background: colors.length > 1
                        ? `linear-gradient(135deg, ${colors.join(", ")})`
                        : colors[0],
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      position: "relative",
                      overflow: "hidden",
                    }}>
                      <span style={{
                        fontSize: "18px",
                        fontWeight: "800",
                        color: tmpl.color_scheme?.text ?? "#ffffff",
                        letterSpacing: "0.05em",
                        textShadow: tmpl.caption_style === "frosted" ? "0 0 15px white" : "none",
                        WebkitTextStroke: tmpl.caption_style === "karaoke" ? "0.5px white" : "none",
                      }}>SAMPLE</span>

                      {!unlocked && (
                        <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <span style={{ fontSize: "0.6rem", letterSpacing: "0.2em", textTransform: "uppercase", color: "#c8102e", border: "1px solid rgba(200,16,46,0.4)", padding: "0.25rem 0.75rem" }}>
                            {tmpl.plan_required.toUpperCase()} PLAN
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ padding: "1rem 1.25rem" }}>
                      <p style={{ fontSize: "0.9rem", fontWeight: "600", color: isSelected ? "#f5f0eb" : "rgba(245,240,235,0.7)", marginBottom: "0.3rem" }}>{tmpl.name}</p>
                      <p style={{ fontSize: "0.72rem", color: "rgba(245,240,235,0.3)", lineHeight: "1.4" }}>{tmpl.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", gap: "1rem" }}>
              <button onClick={() => setStep("upload")} style={{ flex: 1, padding: "1rem", background: "transparent", color: "rgba(245,240,235,0.4)", border: "1px solid rgba(255,255,255,0.08)", fontSize: "0.8rem", letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer", fontFamily: "'Georgia', serif" }}>← Back</button>
              <button onClick={() => selectedTemplate && setStep("caption")} disabled={!selectedTemplate} style={{ flex: 2, padding: "1rem", background: selectedTemplate ? "#8b0014" : "rgba(139,0,20,0.2)", color: selectedTemplate ? "#f5f0eb" : "rgba(245,240,235,0.2)", border: `1px solid ${selectedTemplate ? "rgba(200,16,46,0.6)" : "rgba(200,16,46,0.1)"}`, fontSize: "0.8rem", letterSpacing: "0.2em", textTransform: "uppercase", cursor: selectedTemplate ? "pointer" : "not-allowed", fontFamily: "'Georgia', serif" }}>
                Next — Caption Style →
              </button>
            </div>
          </div>
        )}

        {/* Step 3 — Caption */}
        {step === "caption" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
            <p style={{ fontSize: "0.75rem", color: "rgba(245,240,235,0.3)", textAlign: "right" }}>
              Your balance: <span style={{ color: "#f5f0eb" }}>{userCredits === null ? (accountError ? "Unavailable" : "Loading…") : userCredits + " credits"}</span>
            </p>
            {/* rest of caption step */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "1px", background: "rgba(200,16,46,0.08)", border: "1px solid rgba(200,16,46,0.08)" }}>
              {CAPTION_STYLES.map((style) => (
                <button
                  key={style.id}
                  aria-pressed={selectedCaption === style.id}
                  onClick={() => setSelectedCaption(style.id)}
                  style={{
                    padding: "0",
                    background: selectedCaption === style.id ? "rgba(139,0,20,0.2)" : "rgba(13,3,5,0.5)",
                    border: "none",
                    borderLeft: selectedCaption === style.id ? "2px solid #c8102e" : "2px solid transparent",
                    textAlign: "left",
                    cursor: "pointer",
                    transition: "all 0.2s",
                    overflow: "hidden",
                  }}
                  onMouseEnter={(e) => { if (selectedCaption !== style.id) (e.currentTarget as HTMLElement).style.background = "rgba(139,0,20,0.1)"; }}
                  onMouseLeave={(e) => { if (selectedCaption !== style.id) (e.currentTarget as HTMLElement).style.background = "rgba(13,3,5,0.5)"; }}
                >
                  {isNeonStyle(style.id) ? <NeonCaptionPreview style={style.id} /> : <div style={{ width: "100%", height: "90px", background: "#000", display: "flex", alignItems: style.preview.bottom ? "flex-end" : "center", justifyContent: "center", padding: style.preview.bottom ? "0 0 10px 0" : "0" }}>
                    <span style={{
                      fontSize: style.preview.bottom ? "13px" : "20px",
                      fontWeight: style.preview.bottom ? "400" : "800",
                      color: style.preview.yellow ? "#ffdd00" : "rgba(255,255,255,0.9)",
                      textShadow: style.preview.glow ? "0 0 15px white, 0 0 30px rgba(255,255,255,0.5)" : "none",
                      background: style.preview.highlight ? "rgba(255,255,255,0.12)" : "transparent",
                      padding: style.preview.highlight ? "3px 8px" : "0",
                      WebkitTextStroke: style.preview.yellow ? "0.5px white" : "none",
                    }}>{style.preview.text}</span>
                  </div>}
                  <div style={{ padding: "0.9rem 1.1rem" }}>
                    <p style={{ fontSize: "0.85rem", fontWeight: "600", color: selectedCaption === style.id ? "#f5f0eb" : "rgba(245,240,235,0.7)", marginBottom: "0.2rem" }}>{style.label}</p>
                    <p style={{ fontSize: "0.7rem", color: "rgba(245,240,235,0.3)" }}>{style.desc}</p>
                  </div>
                </button>
              ))}
            </div>



            <div style={{ display: "flex", gap: "1rem" }}>
              <button onClick={() => setStep("template")} style={{ flex: 1, padding: "1rem", background: "transparent", color: "rgba(245,240,235,0.4)", border: "1px solid rgba(255,255,255,0.08)", fontSize: "0.8rem", letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer", fontFamily: "'Georgia', serif" }}>← Back</button>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.75rem 1rem", background: "rgba(139,0,20,0.1)", border: "1px solid rgba(200,16,46,0.2)" }}>
                  <span style={{ fontSize: "0.7rem", letterSpacing: "0.2em", textTransform: "uppercase", color: "rgba(245,240,235,0.4)" }}>Credit Cost</span>
                  <span style={{ fontSize: "1rem", fontWeight: "700", color: "#c8102e" }}>
                    {creditCost(userPlan, selectedTemplate?.background_type, selectedCaption)} credits
                  </span>
                </div>
                <div style={{ display: "flex", gap: "1rem" }}>
                  <button onClick={() => setStep("template")} style={{ flex: 1, padding: "1rem", background: "transparent", color: "rgba(245,240,235,0.4)", border: "1px solid rgba(255,255,255,0.08)", fontSize: "0.8rem", letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer", fontFamily: "'Georgia', serif" }}>← Back</button>
                  <button onClick={submissionUnconfirmed ? () => router.push("/dashboard") : handleSubmit} disabled={loading || userCredits === null || !!accountError} style={{ flex: 2, padding: "1rem", background: "#8b0014", color: "#f5f0eb", border: "1px solid rgba(200,16,46,0.6)", fontSize: "0.8rem", letterSpacing: "0.2em", textTransform: "uppercase", cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.6 : 1, fontFamily: "'Georgia', serif" }}>
                    {loading ? "Creating..." : submissionUnconfirmed ? "Check Dashboard →" : "Create Video →"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
