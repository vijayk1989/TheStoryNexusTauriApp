import { parseResponseItalics } from "./formattedResponse";
import { IS_ITALIC } from "lexical";

export function ResponseTextPreview({
  text,
  italics,
}: {
  text: string;
  italics?: boolean;
}) {
  if (!italics) return <>{text}</>;
  return (
    <>
      {parseResponseItalics(text).map((run, index) =>
        run.format & IS_ITALIC ? <em key={index}>{run.text}</em> : run.text,
      )}
    </>
  );
}
