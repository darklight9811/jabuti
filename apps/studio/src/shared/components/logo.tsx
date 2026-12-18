import src from "./logo.svg?url";

/** The jabuti mark. Decorative: the name is written next to it wherever it matters. */
export const Logo = ({ className = "size-6" }: { className?: string }) => <img src={src} alt="" className={`shrink-0 ${className}`} />;
