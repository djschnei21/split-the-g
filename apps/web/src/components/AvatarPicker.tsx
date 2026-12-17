import { AVATAR_EMOJIS, type AvatarEmoji } from "@split-the-g/shared";

const labels: Record<AvatarEmoji, string> = {
  "🍺": "Pint",
  "☘️": "Shamrock",
  "🎯": "Bullseye",
  "⭐": "Star",
  "🥨": "Pretzel",
  "🫧": "Bubbles",
};

export function AvatarPicker({ value, onChange }: { value: AvatarEmoji; onChange: (emoji: AvatarEmoji) => void }) {
  return (
    <fieldset>
      <legend>Avatar</legend>
      <div className="avatars">
        {AVATAR_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-pressed={value === emoji}
            aria-label={labels[emoji]}
            onClick={() => onChange(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
