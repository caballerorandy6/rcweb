// Keywords of a text to the business number. They are Twilio's default lists,
// which it applies on its side, except YES: Twilio unblocks the number with it,
// but here it is a normal message. People answer YES to confirm an appointment,
// and that is not agreeing to marketing texts.

export type SmsCommand = "OPT_IN" | "OPT_OUT" | "HELP";

const COMMANDS: Record<string, SmsCommand> = {
  START: "OPT_IN",
  UNSTOP: "OPT_IN",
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
