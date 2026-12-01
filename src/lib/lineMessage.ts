export interface LineMemo {
  title: string;
  body: string;
}

const MAX_TITLE_LENGTH = 500;

export function convertLineMessage(text: string): LineMemo | null {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const titleIndex = lines.findIndex((line) => line.trim().length > 0);
  if (titleIndex < 0) {
    return null;
  }

  const title = lines[titleIndex]!.trim();
  if (title.length > MAX_TITLE_LENGTH) {
    const lastCodeUnit = title.charCodeAt(MAX_TITLE_LENGTH - 1);
    const firstOmittedCodeUnit = title.charCodeAt(MAX_TITLE_LENGTH);
    const splitsSurrogatePair = lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff &&
      firstOmittedCodeUnit >= 0xdc00 && firstOmittedCodeUnit <= 0xdfff;
    return {
      title: title.slice(0, splitsSurrogatePair ? MAX_TITLE_LENGTH - 1 : MAX_TITLE_LENGTH),
      body: normalized,
    };
  }

  const body = lines.slice(titleIndex + 1).join('\n');
  return { title, body: body.trim().length > 0 ? body : normalized };
}
