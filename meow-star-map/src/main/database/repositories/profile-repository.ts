import { nowIso } from '../../../shared/media/timestamp'
import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor } from '../write-executor'

export interface ProfileDto {
  uid: string
  nickname: string
  level: number | null
  mediaCount: number
}

/** 游戏档案：profiles 表存昵称，账号列表与现有媒体 account_uid 合并 */
export class ProfileRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  list(): ProfileDto[] {
    const counts = new Map(
      this.db
        .prepare<{ uid: string; n: number }>(
          'SELECT account_uid AS uid, COUNT(*) AS n FROM media_files WHERE is_deleted = 0 GROUP BY account_uid'
        )
        .all()
        .map((row) => [row.uid, Number(row.n)])
    )
    const named = new Map(
      this.db
        .prepare<{ uid: string; nickname: string; level: number | null }>(
          'SELECT uid, nickname, level FROM profiles'
        )
        .all()
        .map((row) => [row.uid, row])
    )
    const uids = new Set([...counts.keys(), ...named.keys()])
    if (uids.size === 0) uids.add('default')
    return [...uids]
      .sort((a, b) => a.localeCompare(b))
      .map((uid) => {
        const saved = named.get(uid)
        return {
          uid,
          nickname: saved?.nickname ?? '',
          level: saved?.level ?? null,
          mediaCount: counts.get(uid) ?? 0
        }
      })
  }

  async upsert(uid: string, nickname: string, level?: number | null): Promise<void> {
    if (level === undefined) {
      await this.writer.execute(
        `INSERT INTO profiles(uid, nickname, created_at) VALUES (?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET nickname = excluded.nickname
         WHERE profiles.nickname <> excluded.nickname`,
        [uid, nickname, nowIso()]
      )
      return
    }
    await this.writer.execute(
      `INSERT INTO profiles(uid, nickname, level, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET nickname = excluded.nickname, level = excluded.level
       WHERE profiles.nickname <> excluded.nickname OR profiles.level IS NOT excluded.level`,
      [uid, nickname, level, nowIso()]
    )
  }

  async remove(uid: string): Promise<void> {
    await this.writer.execute('DELETE FROM profiles WHERE uid = ?', [uid])
  }
}
