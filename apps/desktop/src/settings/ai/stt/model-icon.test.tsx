import { i18n } from "@lingui/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LocalModelLabel } from "./model-icon";

import { messages as zhMessages } from "~/i18n/locales/zh/messages";

describe("LocalModelLabel", () => {
  afterEach(() => {
    cleanup();
    i18n.load("en", {});
    i18n.activate("en");
  });

  it("localizes the fallback soniqo icon title without exposing Soniqo", () => {
    i18n.load("en", {});
    i18n.activate("en");
    const { container, rerender } = render(
      <LocalModelLabel model="soniqo-custom" label="Custom" />,
    );
    expect(container.querySelector('[title="On-device"]')).not.toBeNull();
    expect(container.querySelector('[title="Soniqo"]')).toBeNull();

    i18n.load("zh", zhMessages);
    i18n.activate("zh");
    rerender(<LocalModelLabel model="soniqo-custom" label="Custom" />);
    expect(container.querySelector('[title="本机模型"]')).not.toBeNull();
    expect(container.querySelector('[title="Soniqo"]')).toBeNull();
  });
});
