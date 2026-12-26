import { Injectable } from '@nestjs/common';
import { sql, type Insertable, type Kysely } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { type TransactionHandle } from 'src/database.js';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import { SyncEntityType } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import { SessionSyncCheckpointTable } from 'src/schema/tables/sync-checkpoint.table.js';

@Injectable()
export class SyncCheckpointRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  @GenerateSql({ params: [DummyValue.UUID] })
  getAll(sessionId: string, trx?: TransactionHandle) {
    return (trx?.unwrap() ?? this.db)
      .selectFrom('session_sync_checkpoint')
      .select(['type', 'ack'])
      .where('sessionId', '=', sessionId)
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  getPendingResets(sessionId: string, trx?: TransactionHandle) {
    return (trx?.unwrap() ?? this.db)
      .selectFrom('session_sync_checkpoint')
      .select(['type', 'updateId'])
      .where('sessionId', '=', sessionId)
      .where('isPendingReset', '=', sql.lit(true))
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID, DummyValue.TRANSACTION] })
  getOldest(sessionId: string, trx: TransactionHandle) {
    return trx
      .unwrap()
      .selectFrom('session_sync_checkpoint')
      .select('createdAt')
      .where('sessionId', '=', sessionId)
      .orderBy('createdAt', 'asc')
      .limit(1)
      .executeTakeFirst();
  }

  upsertAll(items: Insertable<SessionSyncCheckpointTable>[], trx?: TransactionHandle) {
    return (trx?.unwrap() ?? this.db)
      .insertInto('session_sync_checkpoint')
      .values(items)
      .onConflict((oc) =>
        oc.columns(['sessionId', 'type']).doUpdateSet((eb) => ({
          ack: eb.ref('excluded.ack'),
        })),
      )
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  deleteAll(sessionId: string, types?: SyncEntityType[]) {
    return this.db
      .deleteFrom('session_sync_checkpoint')
      .where('sessionId', '=', sessionId)
      .$if(!!types, (qb) => qb.where('type', 'in', types!))
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID, SyncEntityType.AssetOcrV1, DummyValue.UUID] })
  deletePendingReset(sessionId: string, type: SyncEntityType, updateId?: string) {
    return this.db
      .deleteFrom('session_sync_checkpoint')
      .where('sessionId', '=', sessionId)
      .where('type', '=', type)
      .where('isPendingReset', '=', sql.lit(true))
      .$if(!!updateId, (qb) => qb.where('updateId', '=', updateId!))
      .execute();
  }

  /** Open transactions can still commit changes with older ids, so acks have to stay behind them */
  @GenerateSql()
  async getMaxAck() {
    const { rows } = await sql<{ maxAckId: string }>`
      select
        left(immich_uuid_v7(least(now(), min(activity.xact_start)) - interval '1 millisecond')::text, 13)
          || '-7000-8000-000000000000' as "maxAckId"
      from pg_locks as locks
      inner join pg_class as class on class.oid = locks.relation
      inner join pg_stat_activity as activity on activity.pid = locks.pid
      where locks.mode = 'RowExclusiveLock'
        and class.relkind = 'r'
        and class.relname != 'session_sync_checkpoint'
        and activity.datname = current_database()
    `.execute(this.db);

    return rows[0];
  }

  @GenerateSql({ params: [DummyValue.TRANSACTION] })
  getNow(trx: TransactionHandle) {
    return trx
      .unwrap()
      .selectNoFrom((eb) => [
        eb.fn<string>('immich_uuid_v7', [sql.raw<Date>("now() - interval '1 millisecond'")]).as('nowId'),
      ])
      .executeTakeFirstOrThrow();
  }
}
