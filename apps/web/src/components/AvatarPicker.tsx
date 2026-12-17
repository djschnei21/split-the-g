import { AVATAR_EMOJIS, DEFAULT_AVATAR, type AvatarEmoji } from "@split-the-g/shared";

export function AvatarPicker({ value, onChange }: { value: AvatarEmoji; onChange: (emoji: AvatarEmoji) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Avatar">
      {AVATAR_EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-pressed={value === emoji}
          className={`min-h-11 min-w-11 rounded-full text-2xl ${value === emoji ? "bg-gold text-stout" : "border border-cream/30"}`}
          onClick={() => onChange(emoji)}
        >
          <span className="sr-only">{emoji === DEFAULT_AVATAR ? "Pint" : "Avatar"} </span>
          {emoji}
        </button>
      ))}
    </div>
  );
}
