import { createHash } from 'node:crypto';
import type { OCR } from 'src/repositories/machine-learning.repository.js';

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export type OcrModelResult = {
  modelName: string;
  result: OCR;
};

export const getOcrModelNames = (ocr: { modelName: string; additionalModelNames?: string[] }) => [
  ocr.modelName,
  ...(ocr.additionalModelNames ?? []).filter((modelName) => modelName !== ocr.modelName),
];

export const getOcrOptionsHash = (ocr: {
  maxResolution: number;
  minDetectionScore: number;
  minRecognitionScore: number;
}) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        version: 1,
        maxResolution: ocr.maxResolution,
        minDetectionScore: ocr.minDetectionScore,
        minRecognitionScore: ocr.minRecognitionScore,
      }),
    )
    .digest('hex');

type OcrBox = {
  box: number[];
  boxScore: number;
  text: string;
  textScore: number;
};

type OcrCandidate = OcrBox & {
  modelName: string;
};

const getBoxes = (result: OCR): OcrBox[] => {
  const boxes: OcrBox[] = [];
  for (let i = 0; i < result.text.length; i++) {
    const boxOffset = i * 8;
    boxes.push({
      box: result.box.slice(boxOffset, boxOffset + 8),
      boxScore: result.boxScore[i],
      text: result.text[i],
      textScore: result.textScore[i],
    });
  }
  return boxes;
};

const boxBounds = (box: number[]) => {
  const xs = [box[0], box[2], box[4], box[6]];
  const ys = [box[1], box[3], box[5], box[7]];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY };
};

const intersectionOverUnion = (first: number[], second: number[]): number => {
  const a = boxBounds(first);
  const b = boxBounds(second);
  const width = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const height = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const intersection = width * height;
  if (intersection === 0) {
    return 0;
  }
  const areaA = (a.maxX - a.minX) * (a.maxY - a.minY);
  const areaB = (b.maxX - b.minX) * (b.maxY - b.minY);
  return intersection / (areaA + areaB - intersection);
};

const choosePrimaryCandidate = (candidates: OcrCandidate[]): OcrCandidate => {
  const scored = candidates.map((candidate, index) => {
    const hasArabic = ARABIC_SCRIPT.test(candidate.text);
    const modelIsArabic = candidate.modelName.startsWith('ARABIC__');
    const scriptRank = hasArabic ? (modelIsArabic ? 2 : 0) : modelIsArabic ? 0 : 1;
    return { candidate, index, scriptRank };
  });
  scored.sort(
    (a, b) => b.scriptRank - a.scriptRank || b.candidate.textScore - a.candidate.textScore || a.index - b.index,
  );
  return scored[0].candidate;
};

const parseSingleOcrResult = (
  id: string,
  { box, boxScore, text, textScore }: OCR,
  tokenize: (text: string) => string[],
) => {
  const ocrDataList = [];
  const searchTokens = [];
  for (let i = 0; i < text.length; i++) {
    const rawText = text[i];
    const boxOffset = i * 8;
    ocrDataList.push({
      assetId: id,
      x1: box[boxOffset],
      y1: box[boxOffset + 1],
      x2: box[boxOffset + 2],
      y2: box[boxOffset + 3],
      x3: box[boxOffset + 4],
      y3: box[boxOffset + 5],
      x4: box[boxOffset + 6],
      y4: box[boxOffset + 7],
      boxScore: boxScore[i],
      textScore: textScore[i],
      text: rawText,
    });
    searchTokens.push(...tokenize(rawText));
  }

  return { ocrDataList, searchText: searchTokens.join(' ') };
};

export const parseOcrResults = (id: string, results: OcrModelResult[], tokenize: (text: string) => string[]) => {
  if (results.length === 1) {
    return parseSingleOcrResult(id, results[0].result, tokenize);
  }

  const display = results.find(({ result }) => result.text.length > 0) ?? results[0];
  const displayBoxes = getBoxes(display.result);
  const allBoxes = results.map(({ modelName, result }) => ({ modelName, boxes: getBoxes(result) }));
  const ocrDataList = [];
  const searchTokens = new Set<string>();

  for (const { boxes } of allBoxes) {
    for (const { text } of boxes) {
      for (const token of tokenize(text)) {
        searchTokens.add(token);
      }
    }
  }

  for (const [boxIndex, displayBox] of displayBoxes.entries()) {
    const candidates: OcrCandidate[] = [];
    for (const { modelName, boxes } of allBoxes) {
      const sameIndex = boxIndex < boxes.length && intersectionOverUnion(displayBox.box, boxes[boxIndex].box) >= 0.5;
      const matched = sameIndex
        ? boxes[boxIndex]
        : boxes
            .map((box) => ({ box, score: intersectionOverUnion(displayBox.box, box.box) }))
            .sort((a, b) => b.score - a.score)
            .find(({ score }) => score >= 0.5)?.box;
      if (!matched) {
        continue;
      }
      candidates.push({ ...matched, modelName });
    }

    const chosen =
      candidates.length > 0 ? choosePrimaryCandidate(candidates) : { ...displayBox, modelName: display.modelName };
    const box = displayBox.box;
    ocrDataList.push({
      assetId: id,
      x1: box[0],
      y1: box[1],
      x2: box[2],
      y2: box[3],
      x3: box[4],
      y3: box[5],
      x4: box[6],
      y4: box[7],
      boxScore: displayBox.boxScore,
      textScore: chosen.textScore,
      text: chosen.text,
    });
  }

  return { ocrDataList, searchText: [...searchTokens].join(' ') };
};
