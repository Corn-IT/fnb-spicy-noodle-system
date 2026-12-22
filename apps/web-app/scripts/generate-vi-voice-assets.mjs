import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, '../public/audio/vi');
const PHRASES_DIR = path.join(OUTPUT_DIR, 'phrases');
const FORCE_REGENERATE = process.argv.includes('--force');

const BASE_CLIPS = [
  { file: 'ban.mp3', text: 'Bàn' },
  { file: 'co-don-moi.mp3', text: 'có đơn mới' },
  { file: 'co-don-goi-them.mp3', text: 'có đơn gọi thêm' },
  { file: 'nhac-lai.mp3', text: 'Nhắc lại' },
  { file: 'chua-xac-nhan.mp3', text: 'chưa xác nhận' },
  { file: 'dang-cho-xac-nhan.mp3', text: 'đang chờ xác nhận đơn' },
  ...Array.from({ length: 30 }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(2, '0');
    return { file: `${padded}.mp3`, text: String(num) };
  }),
];

const PHRASE_CLIPS = Array.from({ length: 30 }, (_, idx) => {
  const num = idx + 1;
  const padded = String(num).padStart(2, '0');
  return [
    { file: `ban-${padded}-new.mp3`, text: `Bàn ${num} có đơn mới` },
    { file: `ban-${padded}-addon.mp3`, text: `Bàn ${num} có đơn gọi thêm` },
    { file: `ban-${padded}-new-reminder.mp3`, text: `Nhắc lại: Bàn ${num} có đơn mới chưa xác nhận` },
    { file: `ban-${padded}-addon-reminder.mp3`, text: `Nhắc lại: Bàn ${num} có đơn gọi thêm chưa xác nhận` },
  ];
}).flat();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidAudioBuffer(buf) {
  if (!buf || buf.length < 512) return false;
  const head = buf.subarray(0, 16).toString('utf8').trimStart();
  return !head.startsWith('<');
}

async function isExistingFileValid(filePath) {
  try {
    const existing = await fs.readFile(filePath);
    return isValidAudioBuffer(existing);
  } catch {
    return false;
  }
}

async function fetchTtsBuffer(text) {
  const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(text)}`;
  const maxAttempts = 3;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for text "${text}"`);
      }
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (contentType && !contentType.includes('audio/') && !contentType.includes('octet-stream')) {
        throw new Error(`Unexpected content-type "${contentType}" for text "${text}"`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!isValidAudioBuffer(buf)) {
        throw new Error(`Invalid audio buffer (len=${buf.length}) for text "${text}"`);
      }
      return buf;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(400 * attempt);
      }
    }
  }

  throw lastError ?? new Error(`Failed to fetch TTS for "${text}"`);
}

async function generateClipBatch(targetDir, clips) {
  let generated = 0;
  let skipped = 0;

  for (const clip of clips) {
    const outPath = path.join(targetDir, clip.file);
    if (!FORCE_REGENERATE && (await isExistingFileValid(outPath))) {
      skipped += 1;
      continue;
    }
    const buf = await fetchTtsBuffer(clip.text);
    await fs.writeFile(outPath, buf);
    generated += 1;
    await sleep(120);
  }

  return { generated, skipped };
}

async function main() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.mkdir(PHRASES_DIR, { recursive: true });

  const baseResult = await generateClipBatch(OUTPUT_DIR, BASE_CLIPS);
  const phraseResult = await generateClipBatch(PHRASES_DIR, PHRASE_CLIPS);

  console.log(
    `Base clips: generated=${baseResult.generated}, skipped=${baseResult.skipped} in ${OUTPUT_DIR}`,
  );
  console.log(
    `Phrase clips: generated=${phraseResult.generated}, skipped=${phraseResult.skipped} in ${PHRASES_DIR}`,
  );
}

main().catch((err) => {
  console.error('Failed to generate voice assets:', err);
  process.exit(1);
});
