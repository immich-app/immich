import { Injectable } from '@nestjs/common';
import { OnJob } from 'src/decorators.js';
import { AssetVisibility, JobName, JobStatus, QueueName } from 'src/enum.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { tokenizeForSearch } from 'src/utils/database.js';
import { batched, isOcrEnabled } from 'src/utils/misc.js';
import { parseOcrResults, type OcrModelResult } from 'src/utils/ocr.js';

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

    for await (const assets of batched(this.assetJobRepository.streamForOcrJob(force))) {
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

    const modelNames = [
      machineLearning.ocr.modelName,
      ...(machineLearning.ocr.additionalModelNames ?? []).filter(
        (modelName) => modelName !== machineLearning.ocr.modelName,
      ),
    ];
    const results: OcrModelResult[] = [];
    for (const [index, modelName] of modelNames.entries()) {
      try {
        const result = await this.machineLearningRepository.ocr(asset.previewFile, {
          ...machineLearning.ocr,
          modelName,
        });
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
