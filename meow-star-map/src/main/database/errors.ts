export type DatabaseFailureKind = 'open' | 'integrity' | 'migration' | 'query' | 'worker'

export class DatabaseError extends Error {
  readonly kind: DatabaseFailureKind

  constructor(kind: DatabaseFailureKind, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DatabaseError'
    this.kind = kind
  }
}
