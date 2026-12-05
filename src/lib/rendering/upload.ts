export const MAX_UPLOAD_BYTES = 25_000_000;
export const AUDIO_EXTENSIONS = ["mp3", "mp4", "wav", "m4a"];

export function audioExtension(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  if (dot < 1) return undefined;
  const ext = name.slice(dot + 1).toLowerCase();
  return AUDIO_EXTENSIONS.includes(ext) ? ext : undefined;
}

export function audioUploadError(file: { name: string; size: number }): string | null {
  if (!audioExtension(file.name)) return "This file type isn't supported. Choose an MP3, MP4, WAV, or M4A.";
  if (!Number.isFinite(file.size) || file.size <= 0) return "This file is empty. Choose a new copy of your audio.";
  if (file.size > MAX_UPLOAD_BYTES) return "This file exceeds 25 MB. Trim or compress it, then try again.";
  return null;
}

export function ownedUploadUrl(value: string, userId: string, supabaseUrl: string): URL {
  const url = new URL(value);
  const origin = new URL(supabaseUrl);
  const prefix = `/storage/v1/object/public/uploads/${userId}/`;
  const path = decodeURIComponent(url.pathname);
  const name = path.slice(prefix.length);
  const extension = audioExtension(name);
  if (url.origin !== origin.origin || url.protocol !== "https:" || url.username ||
      url.password || url.search || url.hash || !path.startsWith(prefix) ||
      !name || name.includes("/") || name.includes("\\") ||
      !extension) {
    throw new Error("Choose an audio file uploaded to your own account");
  }
  return url;
}
