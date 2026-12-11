import { unzipSync, strFromU8 } from 'fflate';
import { parseStudyBatch, type LocalStudyBatch } from './shadowing-data';

const maxCompressed = 48 * 1024 * 1024;
const maxExpanded = 72 * 1024 * 1024;

export async function importStudyArchive(file: File): Promise<LocalStudyBatch[]> {
  if (file.size > maxCompressed) throw new Error('资源 ZIP 超过 48 MB，请分批导入。');
  let expanded = 0;
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: ({ name, originalSize }) => {
      if (name.startsWith('__MACOSX/') || !/(^|\/)(?:manifest\.json|ja\.txt|zh\.txt|[A-Za-z0-9_.-]+\.mp3)$/iu.test(name))
        return false;
      expanded += originalSize;
      if (expanded > maxExpanded || (!name.toLowerCase().endsWith('.mp3') && originalSize > 2 * 1024 * 1024))
        throw new Error('资源解压后过大，请分批导入。');
      return true;
    },
  });
  const batches = [];
  const ids = new Set<string>();
  for (const name of Object.keys(archive).sort()) {
    if (!/(^|\/)manifest\.json$/u.test(name)) continue;
    const folder = name.slice(0, -'manifest.json'.length);
    const manifest = parseStudyBatch(JSON.parse(strFromU8(archive[name])));
    if (ids.has(manifest.batchId)) throw new Error('资源包包含重复批次 ' + manifest.batchId + '。');
    ids.add(manifest.batchId);
    const audio = archive[folder + manifest.audio];
    if (!audio?.length) throw new Error(manifest.batchId + ' 缺少 MP3 音频。');
    batches.push({
      manifest, audio: new Blob([Uint8Array.from(audio)], { type: 'audio/mpeg' }),
      ja: archive[folder + 'ja.txt'] && strFromU8(archive[folder + 'ja.txt']),
      zh: archive[folder + 'zh.txt'] && strFromU8(archive[folder + 'zh.txt']),
    });
  }
  if (!batches.length) throw new Error('ZIP 中没有可导入的材料批次。');
  return batches;
}
