import { useLingui } from "@lingui/react/macro";
import type { ComponentProps } from "react";

import { Toaster } from "@anlg/ui/components/ui/toast";

export function LocalizedToaster(props: ComponentProps<typeof Toaster>) {
  const { t } = useLingui();
  return <Toaster dismissLabel={t`Dismiss`} {...props} />;
}
