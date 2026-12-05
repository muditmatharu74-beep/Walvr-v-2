export const MAX_UPLOAD_BYTES = 25_000_000;
const STORAGE_AUDIO_TYPES: Record<string, readonly [string, ...string[]]> = {
  mp3: ["audio/mpeg", "audio/mp3", "audio/x-mpeg"],
  wav: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  m4a: ["audio/mp4", "audio/m4a", "audio/x-m4a"],
  mp4: ["audio/mp4", "audio/m4a", "audio/x-m4a"],
};
export const AUDIO_EXTENSIONS = Object.keys(STORAGE_AUDIO_TYPES);
export const AUDIO_FORMAT_HELP = "MP3, WAV, M4A, or audio-only MP4";

export function audioExtension(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  if (dot < 1) return undefined;
  const ext = name.slice(dot + 1).toLowerCase();
  return AUDIO_EXTENSIONS.includes(ext) ? ext : undefined;
}

type AudioFile = { name: string; size: number; type?: string };

export function audioStorageType(file: AudioFile): string | undefined {
  const ext = audioExtension(file.name);
  if (!ext) return undefined;
  const accepted = STORAGE_AUDIO_TYPES[ext];
  const type = file.type?.split(";")[0].trim().toLowerCase() ?? "";
  return !type || type === "application/octet-stream" || accepted.includes(type) ? accepted[0] : undefined;
}

export function audioUploadError(file: AudioFile): string | null {
  if (!audioExtension(file.name)) return `This file type isn't supported. Choose ${AUDIO_FORMAT_HELP}.`;
  if (!Number.isFinite(file.size) || file.size <= 0) return "This file is empty. Choose a new copy of your audio.";
  if (file.size > MAX_UPLOAD_BYTES) return "This file exceeds 25 MB. Trim or compress it, then try again.";
  if (!audioStorageType(file)) {
    return file.type?.trim().toLowerCase().startsWith("video/")
      ? "Choose an audio file, not a video. Export the sound as MP3, WAV, or M4A and try again."
      : `The file's audio format doesn't match its extension. Export it as ${AUDIO_FORMAT_HELP} and try again.`;
  }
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
