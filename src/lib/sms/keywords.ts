// Keywords of a text to the business number. The opt-out and opt-in lists
// are Twilio's default ones: Twilio blocks or unblocks the number on its
// side for exactly these words, so the database must follow the same list.

export type SmsCommand = "OPT_IN" | "OPT_OUT" | "HELP";

const COMMANDS: Record<string, SmsCommand> = {
  START: "OPT_IN",
  UNSTOP: "OPT_IN",
  YES: "OPT_IN",
  SUBSCRIBE: "OPT_IN",
  STOP: "OPT_OUT",
  STOPALL: "OPT_OUT",
  UNSUBSCRIBE: "OPT_OUT",
  CANCEL: "OPT_OUT",
  END: "OPT_OUT",
  QUIT: "OPT_OUT",
  REVOKE: "OPT_OUT",
  OPTOUT: "OPT_OUT",
  HELP: "HELP",
  INFO: "HELP",
};

/** The command a text is, if it is one word of the lists ("Stop." counts, "stop it" does not) */
export function smsCommand(text: string | null | undefined): SmsCommand | null {
  const word = (text ?? "")
    .trim()
    .toUpperCase()
    .replace(/^[^A-Z]+|[^A-Z]+$/g, "");
  return COMMANDS[word] ?? null;
}
