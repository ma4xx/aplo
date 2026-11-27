import { afterEach, describe, expect, it, vi } from "vitest";

const osMocks = vi.hoisted(() => ({
  platform: "macos",
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => osMocks.platform,
}));

async function steps(flags: {
  accounts: boolean;
  imports: boolean;
  platform?: string;
}) {
  osMocks.platform = flags.platform ?? "macos";
  vi.resetModules();
  vi.doMock("~/shared/features", () => ({
    ACCOUNTS_ENABLED: flags.accounts,
    IMPORTS_ENABLED: flags.imports,
  }));
  const config = await import("./config");
  const order: string[] = [config.getInitialStep()];
  for (let next = config.getNextStep(order[0] as never); next; ) {
    order.push(next);
    next = config.getNextStep(next);
  }
  return order;
}

describe("onboarding steps", () => {
  afterEach(() => {
    osMocks.platform = "macos";
    vi.doUnmock("~/shared/features");
    vi.resetModules();
  });

  it("skips sign-in and meeting-history import while those are off", async () => {
    expect(await steps({ accounts: false, imports: false })).toEqual([
      "permissions",
      "transcription",
      "trial",
      "assistant",
      "calendar",
      "final",
    ]);
  });

  it("brings both steps back when their switches are on", async () => {
    expect(await steps({ accounts: true, imports: true })).toEqual([
      "permissions",
      "login",
      "transcription",
      "trial",
      "assistant",
      "calendar",
      "imports",
      "final",
    ]);
  });

  it("omits permissions outside macOS while keeping the new onboarding steps", async () => {
    expect(
      await steps({ accounts: false, imports: false, platform: "windows" }),
    ).toEqual(["transcription", "trial", "assistant", "calendar", "final"]);
  });
});
