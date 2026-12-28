import { Injectable } from '@nestjs/common';
import { OnJob } from 'src/decorators.js';
import { AssetVisibility, JobName, JobStatus, QueueName } from 'src/enum.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { tokenizeForSearch } from 'src/utils/database.js';
import { batched, isOcrEnabled } from 'src/utils/misc.js';
import {
  getOcrModelNames,
  getOcrOptionsHash,
  parseOcrResults,
  type OcrModelResult,
} from 'src/utils/ocr.js';

@Injectable()
export class OcrService extends BaseService {
  @OnJob({ name: JobName.OcrQueueAll, queue: QueueName.Ocr })
  async handleQueueOcr({ force }: JobOf<JobName.OcrQueueAll>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: false });
    if (!isOcrEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    if (force) {
      await this.ocrRepository.deleteAll();
    }

    const optionsHash = getOcrOptionsHash(machineLearning.ocr);
    const models = getOcrModelNames(machineLearning.ocr).map((modelName) => ({ modelName, optionsHash }));

    for await (const assets of batched(this.assetJobRepository.streamForOcrJob(force, models))) {
      await this.jobRepository.queueAll(assets.map((asset) => ({ name: JobName.Ocr, data: { id: asset.id } })));
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.Ocr, queue: QueueName.Ocr })
  async handleOcr({ id }: JobOf<JobName.Ocr>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: true });
    if (!isOcrEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    const asset = await this.assetJobRepository.getForOcr(id);
    if (!asset || !asset.previewFile) {
      return JobStatus.Failed;
    }

    if (asset.visibility === AssetVisibility.Hidden) {
      return JobStatus.Skipped;
    }

    const optionsHash = getOcrOptionsHash(machineLearning.ocr);
    const modelNames = getOcrModelNames(machineLearning.ocr);
    const cachedResults = (await this.ocrRepository.getModelResults(id)) ?? [];
    const cachedByModel = new Map(
      cachedResults
        .filter((cached) => cached.optionsHash === optionsHash)
        .map((cached) => [cached.modelName, cached.result]),
    );
    const results: OcrModelResult[] = [];
    const newModelResults: Array<OcrModelResult & { optionsHash: string }> = [];

    for (const [index, modelName] of modelNames.entries()) {
      const cached = cachedByModel.get(modelName);
      if (cached) {
        results.push({ modelName, result: cached });
        continue;
      }

      try {
        const result = await this.machineLearningRepository.ocr(asset.previewFile, {
          ...machineLearning.ocr,
          modelName,
        });
        newModelResults.push({ modelName, optionsHash, result });
        results.push({ modelName, result });
      } catch (error) {
        if (index === 0) {
          throw error;
        }
        this.logger.warn(
          `OCR model ${modelName} failed for asset ${id}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }

    await this.ocrRepository.upsertModelResults(id, newModelResults);

    const { ocrDataList, searchText } = parseOcrResults(id, results, tokenizeForSearch);
    await this.ocrRepository.upsert(id, ocrDataList, searchText);

    await this.assetRepository.upsertJobStatus({ assetId: id, ocrAt: new Date() });

    await this.eventRepository.emit('AssetOcrExtracted', {
      userId: asset.ownerId,
      assetId: id,
    });

    this.logger.debug(`Processed ${ocrDataList.length} OCR result(s) for ${id}`);
    return JobStatus.Success;
  }
}
