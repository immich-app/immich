import { AssetFileType, AssetVisibility, ImmichWorker, JobName, JobStatus } from 'src/enum.js';
import { OcrService } from 'src/services/ocr.service.js';
import { getOcrOptionsHash } from 'src/utils/ocr.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { systemConfigStub } from 'test/fixtures/system-config.stub.js';
import { ServiceMocks, makeStream, newTestService } from 'test/utils.js';

describe(OcrService.name, () => {
  let sut: OcrService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(OcrService));

    mocks.config.getWorker.mockReturnValue(ImmichWorker.Microservices);
    mocks.ocr.getModelResults.mockResolvedValue([]);
    mocks.assetJob.getForOcr.mockResolvedValue({
      ownerId: 'user-id',
      visibility: AssetVisibility.Timeline,
      previewFile: '/uploads/user-id/thumbs/path.jpg',
    });
  });

  const mockOcrResult = (...texts: string[]) => {
    mocks.machineLearning.ocr.mockResolvedValue({
      box: texts.flatMap((_, i) => Array.from({ length: 8 }, (_, j) => i * 10 + j)),
      boxScore: texts.map(() => 0.9),
      text: texts,
      textScore: texts.map(() => 0.95),
    });
  };

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('handleQueueOcr', () => {
    it('should do nothing if machine learning is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue(systemConfigStub.machineLearningDisabled);

      await sut.handleQueueOcr({ force: false });

      expect(mocks.database.setDimensionSize).not.toHaveBeenCalled();
    });

    it('should queue the assets without ocr', async () => {
      const asset = AssetFactory.create();
      mocks.assetJob.streamForOcrJob.mockReturnValue(makeStream([asset]));

      await sut.handleQueueOcr({ force: false });

      expect(mocks.job.queueAll).toHaveBeenCalledWith([{ name: JobName.Ocr, data: { id: asset.id } }]);
      expect(mocks.assetJob.streamForOcrJob).toHaveBeenCalledWith(false, [
        { modelName: 'PP-OCRv5_mobile', optionsHash: expect.any(String) },
      ]);
    });

    it('should queue all the assets', async () => {
      const asset = AssetFactory.create();
      mocks.assetJob.streamForOcrJob.mockReturnValue(makeStream([asset]));

      await sut.handleQueueOcr({ force: true });

      expect(mocks.job.queueAll).toHaveBeenCalledWith([{ name: JobName.Ocr, data: { id: asset.id } }]);
      expect(mocks.assetJob.streamForOcrJob).toHaveBeenCalledWith(true, [
        { modelName: 'PP-OCRv5_mobile', optionsHash: expect.any(String) },
      ]);
    });
  });

  describe('handleOcr', () => {
    it('should do nothing if machine learning is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue(systemConfigStub.machineLearningDisabled);

      expect(await sut.handleOcr({ id: '123' })).toEqual(JobStatus.Skipped);

      expect(mocks.asset.getByIds).not.toHaveBeenCalled();
      expect(mocks.machineLearning.encodeImage).not.toHaveBeenCalled();
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should skip assets without a resize path', async () => {
      const asset = AssetFactory.create();
      mocks.assetJob.getForOcr.mockResolvedValue({
        ownerId: 'userId',
        visibility: AssetVisibility.Timeline,
        previewFile: null,
      });

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Failed);

      expect(mocks.ocr.upsert).not.toHaveBeenCalled();
      expect(mocks.machineLearning.ocr).not.toHaveBeenCalled();
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should save the returned objects', async () => {
      const asset = AssetFactory.create();
      mocks.machineLearning.ocr.mockResolvedValue({
        box: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160],
        boxScore: [0.9, 0.8],
        text: ['One Two Three', 'Four Five'],
        textScore: [0.95, 0.85],
      });

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).toHaveBeenCalledWith(
        '/uploads/user-id/thumbs/path.jpg',
        expect.objectContaining({
          modelName: 'PP-OCRv5_mobile',
          minDetectionScore: 0.5,
          minRecognitionScore: 0.8,
          maxResolution: 736,
        }),
      );
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        asset.id,
        [
          {
            assetId: asset.id,
            boxScore: 0.9,
            text: 'One Two Three',
            textScore: 0.95,
            x1: 10,
            y1: 20,
            x2: 30,
            y2: 40,
            x3: 50,
            y3: 60,
            x4: 70,
            y4: 80,
          },
          {
            assetId: asset.id,
            boxScore: 0.8,
            text: 'Four Five',
            textScore: 0.85,
            x1: 90,
            y1: 100,
            x2: 110,
            y2: 120,
            x3: 130,
            y3: 140,
            x4: 150,
            y4: 160,
          },
        ],
        'One Two Three Four Five',
      );
    });

    it('should run additional OCR models and merge their text', async () => {
      const asset = AssetFactory.create();
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: {
          enabled: true,
          ocr: {
            enabled: true,
            modelName: 'ARABIC__PP-OCRv5_mobile',
            additionalModelNames: ['EN__PP-OCRv5_mobile'],
            minDetectionScore: 0.5,
            minRecognitionScore: 0.8,
            maxResolution: 736,
          },
        },
      });
      mocks.machineLearning.ocr
        .mockResolvedValueOnce({
          box: [0, 0, 10, 0, 10, 10, 0, 10, 20, 20, 30, 20, 30, 30, 20, 30],
          boxScore: [0.9, 0.9],
          text: ['فوري', 'wrong'],
          textScore: [0.95, 0.5],
        })
        .mockResolvedValueOnce({
          box: [0, 0, 10, 0, 10, 10, 0, 10, 20, 20, 30, 20, 30, 30, 20, 30],
          boxScore: [0.9, 0.9],
          text: ['fawry', 'Fawry'],
          textScore: [0.8, 0.99],
        });

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).toHaveBeenCalledTimes(2);
      expect(mocks.machineLearning.ocr).toHaveBeenNthCalledWith(
        1,
        '/uploads/user-id/thumbs/path.jpg',
        expect.objectContaining({ modelName: 'ARABIC__PP-OCRv5_mobile' }),
      );
      expect(mocks.machineLearning.ocr).toHaveBeenNthCalledWith(
        2,
        '/uploads/user-id/thumbs/path.jpg',
        expect.objectContaining({ modelName: 'EN__PP-OCRv5_mobile' }),
      );
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        asset.id,
        [
          expect.objectContaining({ text: 'فوري', textScore: 0.95 }),
          expect.objectContaining({ text: 'Fawry', textScore: 0.99 }),
        ],
        'فوري wrong fawry Fawry',
      );
    });

    it('should keep the primary model result if an additional model fails', async () => {
      const asset = AssetFactory.create();
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: {
          enabled: true,
          ocr: {
            enabled: true,
            modelName: 'ARABIC__PP-OCRv5_mobile',
            additionalModelNames: ['EN__PP-OCRv5_mobile'],
            minDetectionScore: 0.5,
            minRecognitionScore: 0.8,
            maxResolution: 736,
          },
        },
      });
      mocks.machineLearning.ocr
        .mockResolvedValueOnce({
          box: [0, 0, 10, 0, 10, 10, 0, 10],
          boxScore: [0.9],
          text: ['فوري'],
          textScore: [0.95],
        })
        .mockRejectedValueOnce(new Error('model failed'));

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, [expect.objectContaining({ text: 'فوري' })], 'فوري');
    });

    it('should skip cached models and run only missing models', async () => {
      const asset = AssetFactory.create();
      const ocrConfig = {
        enabled: true,
        modelName: 'ARABIC__PP-OCRv5_mobile',
        additionalModelNames: ['EN__PP-OCRv5_mobile'],
        minDetectionScore: 0.5,
        minRecognitionScore: 0.8,
        maxResolution: 1632,
      };
      const optionsHash = getOcrOptionsHash(ocrConfig);
      const cachedEnglish = {
        box: [20, 20, 30, 20, 30, 30, 20, 30],
        boxScore: [0.9],
        text: ['cached'],
        textScore: [0.8],
      };
      const arabicResult = {
        box: [0, 0, 10, 0, 10, 10, 0, 10],
        boxScore: [0.9],
        text: ['primary'],
        textScore: [0.95],
      };
      mocks.systemMetadata.get.mockResolvedValue({ machineLearning: { enabled: true, ocr: ocrConfig } });
      mocks.ocr.getModelResults.mockResolvedValue([
        { modelName: 'EN__PP-OCRv5_mobile', optionsHash, result: cachedEnglish },
      ]);
      mocks.machineLearning.ocr.mockResolvedValueOnce(arabicResult);

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).toHaveBeenCalledTimes(1);
      expect(mocks.machineLearning.ocr).toHaveBeenCalledWith(
        '/uploads/user-id/thumbs/path.jpg',
        expect.objectContaining({ modelName: 'ARABIC__PP-OCRv5_mobile' }),
      );
      expect(mocks.ocr.upsertModelResults).toHaveBeenCalledWith(asset.id, [
        { modelName: 'ARABIC__PP-OCRv5_mobile', optionsHash, result: arabicResult },
      ]);
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        asset.id,
        [expect.objectContaining({ text: 'primary' })],
        'primary cached',
      );
    });

    it('should not run inference when all selected models are cached', async () => {
      const asset = AssetFactory.create();
      const ocrConfig = {
        enabled: true,
        modelName: 'ARABIC__PP-OCRv5_mobile',
        additionalModelNames: ['EN__PP-OCRv5_mobile'],
        minDetectionScore: 0.5,
        minRecognitionScore: 0.8,
        maxResolution: 1632,
      };
      const optionsHash = getOcrOptionsHash(ocrConfig);
      const cachedArabic = {
        box: [0, 0, 10, 0, 10, 10, 0, 10],
        boxScore: [0.9],
        text: ['primary'],
        textScore: [0.95],
      };
      const cachedEnglish = {
        box: [20, 20, 30, 20, 30, 30, 20, 30],
        boxScore: [0.9],
        text: ['cached'],
        textScore: [0.9],
      };
      mocks.systemMetadata.get.mockResolvedValue({ machineLearning: { enabled: true, ocr: ocrConfig } });
      mocks.ocr.getModelResults.mockResolvedValue([
        { modelName: 'ARABIC__PP-OCRv5_mobile', optionsHash, result: cachedArabic },
        { modelName: 'EN__PP-OCRv5_mobile', optionsHash, result: cachedEnglish },
      ]);

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).not.toHaveBeenCalled();
      expect(mocks.ocr.upsertModelResults).toHaveBeenCalledWith(asset.id, []);
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        asset.id,
        [expect.objectContaining({ text: 'primary' })],
        'primary cached',
      );
    });

    it('should rerun a cached model when OCR options change', async () => {
      const asset = AssetFactory.create();
      const ocrConfig = {
        enabled: true,
        modelName: 'PP-OCRv5_mobile',
        additionalModelNames: [],
        minDetectionScore: 0.5,
        minRecognitionScore: 0.8,
        maxResolution: 1632,
      };
      const oldOptionsHash = getOcrOptionsHash({ ...ocrConfig, maxResolution: 736 });
      const optionsHash = getOcrOptionsHash(ocrConfig);
      const result = {
        box: [0, 0, 10, 0, 10, 10, 0, 10],
        boxScore: [0.9],
        text: ['text'],
        textScore: [0.95],
      };
      mocks.systemMetadata.get.mockResolvedValue({ machineLearning: { enabled: true, ocr: ocrConfig } });
      mocks.ocr.getModelResults.mockResolvedValue([
        { modelName: 'PP-OCRv5_mobile', optionsHash: oldOptionsHash, result: { ...result, text: ['old'] } },
      ]);
      mocks.machineLearning.ocr.mockResolvedValueOnce(result);

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).toHaveBeenCalledTimes(1);
      expect(mocks.ocr.upsertModelResults).toHaveBeenCalledWith(asset.id, [
        { modelName: 'PP-OCRv5_mobile', optionsHash, result },
      ]);
    });

    it('should apply config settings', async () => {
      const asset = AssetFactory.create();
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: {
          enabled: true,
          ocr: {
            modelName: 'PP-OCRv5_server',
            enabled: true,
            minDetectionScore: 0.8,
            minRecognitionScore: 0.9,
            maxResolution: 1500,
          },
        },
      });
      mockOcrResult();

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Success);

      expect(mocks.machineLearning.ocr).toHaveBeenCalledWith(
        '/uploads/user-id/thumbs/path.jpg',
        expect.objectContaining({
          modelName: 'PP-OCRv5_server',
          minDetectionScore: 0.8,
          minRecognitionScore: 0.9,
          maxResolution: 1500,
        }),
      );
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, [], '');
    });

    it('should skip invisible assets', async () => {
      const asset = AssetFactory.from().file({ type: AssetFileType.Preview }).build();
      mocks.assetJob.getForOcr.mockResolvedValue({
        ownerId: 'userId',
        visibility: AssetVisibility.Hidden,
        previewFile: asset.files[0].path,
      });

      expect(await sut.handleOcr({ id: asset.id })).toEqual(JobStatus.Skipped);

      expect(mocks.machineLearning.ocr).not.toHaveBeenCalled();
      expect(mocks.ocr.upsert).not.toHaveBeenCalled();
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should fail if asset could not be found', async () => {
      mocks.assetJob.getForOcr.mockResolvedValue(void 0);

      expect(await sut.handleOcr({ id: 'non-existent' })).toEqual(JobStatus.Failed);

      expect(mocks.machineLearning.ocr).not.toHaveBeenCalled();
      expect(mocks.ocr.upsert).not.toHaveBeenCalled();
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should emit an event', async () => {
      const asset = AssetFactory.create();
      mockOcrResult('Hello World');

      await sut.handleOcr({ id: asset.id });

      expect(mocks.event.emit).toHaveBeenCalledWith('AssetOcrExtracted', {
        userId: 'user-id',
        assetId: asset.id,
      });
    });

    describe('search tokenization', () => {
      it('should generate bigrams for Chinese text', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('機器學習');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), '機器 器學 學習');
      });

      it('should generate bigrams for Japanese text', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('テスト');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), 'テス スト');
      });

      it('should generate bigrams for Korean text', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('한국어');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), '한국 국어');
      });

      it('should pass through Latin text unchanged', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('Hello World');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), 'Hello World');
      });

      it('should handle mixed CJK and Latin text', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('機器學習Model');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), '機器 器學 學習 Model');
      });

      it('should handle year followed by CJK', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('2024年レポート');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), '2024 年レ レポ ポー ート');
      });

      it('should join multiple OCR boxes', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('機器', 'Learning');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), '機器 Learning');
      });

      it('should normalize whitespace', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('  Hello   World  ');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), 'Hello World');
      });

      it('should keep single CJK characters', async () => {
        const asset = AssetFactory.create();
        mockOcrResult('A', '中', 'B');

        await sut.handleOcr({ id: asset.id });

        expect(mocks.ocr.upsert).toHaveBeenCalledWith(asset.id, expect.any(Array), 'A 中 B');
      });
    });
  });
});
