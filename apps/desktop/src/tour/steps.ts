import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { isRectVisible, type Viewport } from "./positioning";

import type { TabInput } from "~/store/zustand/tabs/schema";

export interface TourStepOverride {
  target?: string;
  title?: MessageDescriptor;
  body?: MessageDescriptor;
}

export interface TourStepContext {
  openNew: (tab: TabInput) => void;
  leaveOverlayTab: () => void;
  getCurrentTabType: () => string | null;
  isTargetVisible: (target: string) => boolean;
}

export interface TourStep {
  id: string;
  target: string;
  fallbackTarget?: string;
  opensOwnView?: boolean;
  centerIfMissing?: boolean;
  title: MessageDescriptor;
  body: MessageDescriptor;
  missingBody?: MessageDescriptor;
  beforeShow?: (
    ctx: TourStepContext,
  ) => TourStepOverride | void | Promise<TourStepOverride | void>;
}

const SIDEBAR_COLLAPSED_TITLE = msg`Expand sidebar`;
const SIDEBAR_COLLAPSED_BODY = msg`The sidebar is collapsed right now. Click here to open it, start a new note, or find past meetings.`;

export function findVisibleTourElement(
  target: string,
  root: ParentNode = document,
  viewport?: Viewport,
): Element | null {
  const escapedTarget = target.replace(/["\\]/g, "\\$&");
  const candidates = root.querySelectorAll(`[data-tour="${escapedTarget}"]`);
  for (const element of candidates) {
    if (element instanceof HTMLElement) {
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
    }
    const rect = element.getBoundingClientRect();
    if (
      isRectVisible(
        {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        },
        viewport,
      )
    ) {
      return element;
    }
  }
  return null;
}

export const PRODUCT_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "record",
    target: "record",
    title: msg`Start & stop recording`,
    body: msg`Click Record to start capturing audio, and Stop when you finish. Press ⌘⇧N anytime to open a new meeting note and start recording right away.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
      }
    },
  },
  {
    id: "memo",
    target: "memo",
    title: msg`Jot down memos`,
    body: msg`Type key points here during a meeting. Your notes save automatically, and on a blank note you can start from a template.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
      }
    },
  },
  {
    id: "transcript",
    target: "transcript",
    centerIfMissing: true,
    title: msg`Live transcript`,
    body: msg`Spoken words appear here in real time while recording. Once you switch to this tab, right-click it to copy, resume listening, or re-transcribe.`,
    missingBody: msg`Spoken words appear here in real time while recording. Once you switch to this tab, right-click it to copy, resume listening, or re-transcribe. The Transcript tab appears once you start recording.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
      }
    },
  },
  {
    id: "ask",
    target: "ask",
    title: msg`Ask anything`,
    body: msg`Ask AI anytime during a meeting — it reads the transcript so far. Set up your own AI assistant in Settings → Intelligence first.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
      }
    },
  },
  {
    id: "more",
    target: "more",
    title: msg`More options`,
    body: msg`Includes meeting info, version history, start or resume listening, audio upload, export, open in a new window, and the floating panel while recording. Click it after the tour to explore.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
      }
    },
  },
  {
    id: "sidebar",
    target: "sidebar",
    fallbackTarget: "sidebar-toggle",
    title: msg`New note & past meetings`,
    body: msg`Start a new note here, or search and browse your past meetings.`,
    beforeShow: (ctx) => {
      if (ctx.getCurrentTabType() === "settings") {
        ctx.leaveOverlayTab();
        return;
      }
      if (!ctx.isTargetVisible("sidebar") && ctx.isTargetVisible("sidebar-toggle")) {
        return {
          target: "sidebar-toggle",
          title: SIDEBAR_COLLAPSED_TITLE,
          body: SIDEBAR_COLLAPSED_BODY,
        };
      }
    },
  },
  {
    id: "advisor",
    target: "advisor",
    opensOwnView: true,
    title: msg`Meeting advisor`,
    body: msg`Meeting advisor shapes how AI helps you in a meeting. The default prompt is written for a product manager — tailor it to your own role, like sales, law, or research.`,
    beforeShow: (ctx) => {
      ctx.openNew({ type: "settings", state: { tab: "advisor" } });
    },
  },
];

export function resolveSidebarFallbackOverride(
  step: TourStep,
  isTargetVisible: (target: string) => boolean,
): TourStepOverride | null {
  if (step.id !== "sidebar") {
    return null;
  }
  if (!isTargetVisible("sidebar") && isTargetVisible("sidebar-toggle")) {
    return {
      target: "sidebar-toggle",
      title: SIDEBAR_COLLAPSED_TITLE,
      body: SIDEBAR_COLLAPSED_BODY,
    };
  }
  return null;
}
