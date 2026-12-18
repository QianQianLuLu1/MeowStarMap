import { createHash } from 'node:crypto'
import { CODES, LIMITS, STATUS, WARN, type Status, type Warning } from '../contract'
import type { BackgroundContext } from '../context'
import type { DecoderCache } from '../cache'
import { getDll, type DllAccess, type DllApi } from '../dll'
import { baseFields } from '../errors'
import type { SafeLogger } from '../log'
import {
  parseClothDiyLocal,
  parseClothDiyPayload,
  type ClothDiyLocalResult,
  type ClothDiyPayloadResult
} from './cloth-diy'
import { parseHomeBuildLocal, type HomeBuildLocalResult } from './home-build'
import { normalizeShareCodeText } from './normalize'

export type ShareCodeType = 'cloth-diy' | 'home-build'
type ShareCodeHint = 'auto' | ShareCodeType

interface CandidateAttempt {
  type: ShareCodeType
  valid: boolean
}

type AcceptedLocal =
  | { type: 'cloth-diy'; local: Extract<ClothDiyLocalResult, { accepted: true }> }
  | { type: 'home-build'; local: Extract<HomeBuildLocalResult, { accepted: true }> }

interface ShareResultPayload {
  timestamp?: number | null
  uidBytesHex?: string | null
  server?: number | null
  payload?: ClothDiyPayloadResult
}

export interface ShareHandlerDeps {
  getDll?: () => DllAccess
  now?: () => number
}

const HINT_VALUES: ShareCodeHint[] = ['auto', 'cloth-diy', 'home-build']

function fingerprint(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex')
}

function typeOrder(hint: ShareCodeHint): ShareCodeType[] {
  if (hint === 'cloth-diy') return ['cloth-diy', 'home-build']
  if (hint === 'home-build') return ['home-build', 'cloth-diy']
  return ['cloth-diy', 'home-build']
}

function tryLocal(api: DllApi, type: ShareCodeType, code: string): AcceptedLocal | null {
  if (type === 'cloth-diy') {
    const parsed = parseClothDiyLocal(api, code)
    return parsed.accepted ? { type, local: parsed } : null
  }
  const parsed = parseHomeBuildLocal(api, code)
  return parsed.accepted ? { type, local: parsed } : null
}

function failure(
  status: Status,
  code: string,
  message: string,
  attempts: CandidateAttempt[],
  warnings: Warning[]
): Record<string, unknown> {
  return {
    ok: false,
    status,
    code,
    error: message,
    type: 'unknown',
    normalized: null,
    candidates: attempts,
    ...baseFields({ warnings })
  }
}

export function createShareHandlers(
  ctx: BackgroundContext,
  cache: DecoderCache,
  logger: SafeLogger,
  deps: ShareHandlerDeps = {}
): { shareCodeParse: (payload: unknown) => Promise<unknown> } {
  const getDllAccess = deps.getDll ?? getDll
  const now = deps.now ?? (() => Date.now())

  const shareCodeParse = async (payload: unknown): Promise<unknown> => {
    const started = now()
    try {
      const input = (payload ?? {}) as Record<string, unknown>
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        return failure(STATUS.invalidInput, CODES.invalidInput, '参数必须为对象', [], [])
      }
      const text = input.text
      if (typeof text !== 'string') {
        return failure(STATUS.invalidInput, CODES.invalidInput, 'text 必须为字符串', [], [])
      }
      if (text.length > LIMITS.maxInputTextLength) {
        return failure(STATUS.limitExceeded, CODES.invalidInput, '分享码文本超过 256KB 上限', [], [])
      }
      const hintRaw = input.hint
      if (hintRaw !== undefined && (typeof hintRaw !== 'string' || !HINT_VALUES.includes(hintRaw as ShareCodeHint))) {
        return failure(STATUS.invalidInput, CODES.invalidInput, 'hint 只能是 auto/cloth-diy/home-build', [], [])
      }
      const hint: ShareCodeHint = (hintRaw as ShareCodeHint | undefined) ?? 'auto'

      const rawPayload = input.payload
      if (rawPayload !== undefined && typeof rawPayload !== 'string') {
        return failure(STATUS.invalidInput, CODES.invalidInput, 'payload 必须为字符串', [], [])
      }
      if (typeof rawPayload === 'string' && rawPayload.length > LIMITS.maxPayloadLength) {
        return failure(STATUS.limitExceeded, CODES.invalidInput, 'payload 超过 256KB 上限', [], [])
      }

      const normalizedResult = normalizeShareCodeText(text)
      const warnings: Warning[] = []
      if (normalizedResult.truncated) warnings.push({ code: WARN.inputTruncated, field: 'candidates' })
      if (normalizedResult.candidates.length === 0) {
        const trimmedEmpty = text.trim() === ''
        return failure(
          STATUS.invalidInput,
          trimmedEmpty ? CODES.shareCodeEmpty : CODES.shareCodeUnrecognized,
          trimmedEmpty ? '分享码为空' : '未能识别分享码',
          [],
          warnings
        )
      }

      const access = getDllAccess()
      if (!access.ok) {
        return failure(STATUS.decoderUnavailable, access.code, access.message, [], warnings)
      }
      const api = access.api

      const order = typeOrder(hint)
      const attempts: CandidateAttempt[] = []
      const accepted: Array<{ code: string; match: AcceptedLocal }> = []
      const maxReportedAttempts = 16
      let attemptBudget = maxReportedAttempts

      for (const candidate of normalizedResult.candidates) {
        let match: AcceptedLocal | null = null
        const cachedFingerprint = fingerprint(candidate)
        for (const type of order) {
          if (attemptBudget <= 0) break
          const cached = cache.getShareCode<AcceptedLocal>(cachedFingerprint)
          let localMatch: AcceptedLocal | null = null
          if (cached && cached.type === type) {
            localMatch = cached
          } else {
            localMatch = tryLocal(api, type, candidate)
            if (localMatch) cache.setShareCode(cachedFingerprint, localMatch)
          }
          attempts.push({ type, valid: localMatch !== null })
          attemptBudget -= 1
          if (localMatch) {
            match = localMatch
            break
          }
        }
        if (match) accepted.push({ code: candidate, match })
        if (accepted.length > 1) break
      }

      if (accepted.length === 0) {
        return failure(
          STATUS.invalidInput,
          CODES.invalidShareCode,
          '分享码无效或不受支持',
          attempts,
          warnings
        )
      }
      if (accepted.length > 1) {
        return failure(
          STATUS.invalidInput,
          CODES.shareCodeAmbiguous,
          '识别到多个有效分享码，无法确定',
          attempts,
          warnings
        )
      }

      const { code: normalized, match } = accepted[0]
      const result: ShareResultPayload =
        match.type === 'cloth-diy'
          ? { timestamp: match.local.timestamp, uidBytesHex: match.local.uidBytesHex }
          : { server: match.local.server }

      if (rawPayload !== undefined) {
        if (match.type === 'cloth-diy') {
          const parsedPayload = parseClothDiyPayload(rawPayload)
          result.payload = parsedPayload
          if (parsedPayload.status === 'invalid') {
            warnings.push({ code: WARN.payloadInvalid, field: 'payload' })
          } else if (parsedPayload.status === 'partial') {
            warnings.push({ code: WARN.partialFields, field: 'payload' })
          }
        } else {
          warnings.push({ code: WARN.partialFields, field: 'payload' })
        }
      }

      const status: Status = warnings.length > 0 ? STATUS.partial : STATUS.ok
      logger.info({
        event: 'handler',
        handler: 'share-code-parse',
        status,
        elapsedMs: now() - started,
        count: 1
      })
      return {
        ok: true,
        status,
        type: match.type,
        normalized,
        candidates: attempts,
        result,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...baseFields(),
        input: { length: normalizedResult.inputLength, normalizedLength: normalized.length }
      }
    } catch {
      const elapsedMs = now() - started
      logger.error({
        event: 'handler',
        handler: 'share-code-parse',
        status: STATUS.decoderError,
        code: CODES.internalError,
        elapsedMs
      })
      return failure(STATUS.decoderError, CODES.internalError, '解码器内部错误', [], [])
    }
  }

  void ctx
  return { shareCodeParse }
}