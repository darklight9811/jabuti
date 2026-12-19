import { type } from "arktype";
import { Check, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { PERSONAS } from "@/features/settings/domain/personas";
import { Panel } from "@/features/settings/ui/panel";
import { loadBase, saveBase } from "@/features/chat/io/settings";

/** The base prompt for the chat: who the model is and how it speaks. Kept in this browser. */
export function BasePrompt() {
  const [saved, setSaved] = useState(loadBase),
    [text, setText] = useState(saved),
    [ok, setOk] = useState(false);
  const bytes = new TextEncoder().encode(text.trim()).length;
  return (
    <Panel
      title="Base prompt"
      note="Sent with every chat message, right before it, as a “### Sistema:” section. Use it to give the model a personality, a way of speaking, or ground rules. Leave it empty for none."
    >
      <div className="flex flex-wrap gap-2">
        {PERSONAS.map(([name, p]) => (
          <Button
            key={name}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setText(p);
              setOk(false);
            }}
          >
            {name}
          </Button>
        ))}
      </div>
      <Textarea
        rows={7}
        placeholder="You are…"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOk(false);
        }}
      />
      <p className="text-xs text-muted-foreground">
        About {bytes} tokens for a byte-level model. Small models read only a short window of text, so a long base prompt leaves little room for the conversation. Models follow it only if they were
        trained on text with a “### Sistema:” section; others may ignore it.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={text.trim() === saved}
          onClick={() => {
            saveBase(text);
            setSaved(text.trim());
            setOk(true);
          }}
        >
          Save
        </Button>
        {saved && (
          <Button
            variant="ghost"
            className="text-destructive hover:bg-destructive/15"
            onClick={() => {
              saveBase("");
              setSaved("");
              setText("");
              setOk(false);
            }}
          >
            <Trash2 />
            Remove
          </Button>
        )}
        {ok && (
          <span className="flex items-center gap-1.5 text-sm text-primary">
            <Check className="size-4" />
            Saved
          </span>
        )}
      </div>
    </Panel>
  );
}
