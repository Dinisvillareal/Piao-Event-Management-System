import React from "react";

/** Renders a label whose text ends in "*" with the asterisk in red (the star marks a required field). */
export function rs(text: string): React.ReactNode {
  const m = text.match(/^(.*?)\s*\*$/);
  if (!m) return text;
  return (
    <>
      {m[1]} <span className="req-star">*</span>
    </>
  );
}

/** A red required-field asterisk. */
export function ReqStar() {
  return <span className="req-star">*</span>;
}
