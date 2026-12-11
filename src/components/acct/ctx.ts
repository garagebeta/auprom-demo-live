import type { AcctSettings, Party } from "@/lib/acct/types";

export type AcctCtx = { settings: AcctSettings; parties: Party[]; reload: () => void };
