/** The authenticated identity behind a request, as the adapter extracted it. */
export type Caller = {
  /**
   * The subject access is checked for. From the client this is always the
   * resolved subject: `resolveSubject`'s result when one is configured.
   */
  subject: string;
  /** The sign-in provider's own subject, when `resolveSubject` replaced it. */
  providerSubject?: string;
  issuer: string;
  verifiedAt?: number;
  sessionId?: string;
  email?: string;
  emailVerified?: boolean;
};

/** A reference to a scope instance, e.g. `{ kind: "org", id: "acme" }`. */
export type ScopeRef<K extends string = string> = { kind: K; id: string };

/** Who performed an audited change. */
export type Actor =
  | { type: "user"; subject: string; issuer: string; role?: string }
  | { type: "reach"; subject: string; issuer: string; platformRole: string }
  | { type: "system"; name: string };

/** How a grant shows up to the scope's members. */
export type GrantVisibility = "visible" | "afterClose" | "hidden";

/** The result of the component's `lookup.get`. */
export type Lookup = {
  membership: { role: string; isOwner: boolean; suspended: boolean } | null;
  grants: {
    grantId: string;
    role: string;
    grantKind: string;
    expiresAt: number;
  }[];
};

/** Every action the audit trail can record. */
export type AuditAction =
  | "scope.created"
  | "scope.deleted"
  | "member.assigned"
  | "member.roleChanged"
  | "member.revoked"
  | "member.left"
  | "member.suspended"
  | "member.resumed"
  | "owner.transferred"
  | "invitation.created"
  | "invitation.revoked"
  | "invitation.accepted"
  | "grant.opened"
  | "grant.closed"
  | "grant.expired"
  | "grant.sessionOpened"
  | "subject.redacted";

export type AccessErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "REVERIFY"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID";
