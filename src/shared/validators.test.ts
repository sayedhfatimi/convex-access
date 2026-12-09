import { describe, expect, it } from "vitest";
import {
  vActor,
  vAuditAction,
  vCaller,
  vGrantVisibility,
} from "./validators.js";

describe("validators", () => {
  it("expose the expected kinds", () => {
    expect(vActor.kind).toBe("union");
    expect(vCaller.kind).toBe("object");
    expect(vGrantVisibility.kind).toBe("union");
    expect(vAuditAction.kind).toBe("union");
  });
  it("vActor has three members", () => {
    expect(vActor.members).toHaveLength(3);
  });
  it("vAuditAction has 17 members", () => {
    expect(vAuditAction.members).toHaveLength(17);
  });
});
