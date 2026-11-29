import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

import { toast } from "@anlg/ui/components/ui/toast";

import { LocalizedToaster } from "./toaster";

import { messages as zhMessages } from "~/i18n/locales/zh/messages";

describe("LocalizedToaster", () => {
  afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
  });

  it("renders a translated Dismiss button for download progress toasts in zh and en", () => {
    const onDismiss = vi.fn();
    const zhI18n = setupI18n({
      locale: "zh",
      messages: { zh: zhMessages },
    });

    const view = render(
      <I18nProvider i18n={zhI18n}>
        <LocalizedToaster />
      </I18nProvider>,
    );

    act(() => {
      toast.loading("正在下载 Qwen3 ASR 0.6B", {
        id: "downloading-model",
        description: "42%",
        duration: Infinity,
        closeButton: true,
        dismissible: true,
        onDismiss,
      });
    });

    expect(screen.getByText("正在下载 Qwen3 ASR 0.6B")).toBeTruthy();
    expect(screen.getByText("42%")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onDismiss).toHaveBeenCalledOnce();

    act(() => toast.dismiss());

    const enI18n = setupI18n({
      locale: "en",
      messages: { en: {} },
    });
    view.rerender(
      <I18nProvider i18n={enI18n}>
        <LocalizedToaster />
      </I18nProvider>,
    );

    act(() => {
      toast.loading("Downloading Qwen3 ASR 0.6B", {
        id: "downloading-model",
        description: "Starting",
        duration: Infinity,
        closeButton: true,
        dismissible: true,
      });
    });

    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });
});
