import path from "node:path";

export const FIXTURE_DIR = path.join(__dirname, ".fixtures");
export const API_URL = process.env.FORGE_API_URL ?? "http://localhost:8000";

export const clip = (name: "valid" | "slow" | "truncated" | "hevc" | "mpeg4") => path.join(FIXTURE_DIR, `${name}.mp4`);
