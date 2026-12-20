import React from "react";
import "./answer-text.css";

// Only create fixed React elements. HTML, links, images and unsupported markup
// stay visible as text. Code is opaque, including inside a bold phrase.
function inline(text: string, codeOnly = false): React.ReactNode {
  const pattern = codeOnly ? /(`[^`\n]+`)/ : /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__)/;
  return text.split(pattern).map((part, i, parts) => {
    if (!(i % 2)) return part;
    if (part.startsWith("__") && (/\w$/.test(parts[i - 1]) || /^\w/.test(parts[i + 1]))) return part;
    return part.startsWith("`")
      ? <code key={i}>{part.slice(1, -1)}</code>
      : <strong key={i}>{inline(part.slice(2, -2), true)}</strong>;
  });
}

function cells(line: string) {
  if (!line.includes("|")) return [];
  const row = [""];
  // A pipe within inline code or escaped by the author belongs to its cell.
  for (const part of line.trim().split(/(`[^`]+`|\\\||\|)/)) {
    if (part === "|") row.push("");
    else row[row.length - 1] += part === "\\|" ? "|" : part;
  }
  if (row.length < 2) return [];
  if (!row[0]) row.shift();
  if (!row.at(-1)) row.pop();
  return row.map(cell => cell.trim());
}

const item = /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])[ \t]+(\S.*)$/;
const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function blocks(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const result: React.ReactNode[] = [];
  let plain: string[] = [];
  function flush() {
    const paragraph = plain.join("\n");
    if (paragraph.trim()) result.push(<p key={result.length}>{inline(paragraph)}</p>);
    plain = [];
  }

  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*[\w.+#-]*$/.exec(line.trimEnd());
    if (fence) {
      flush();
      const marker = fence[1];
      const start = ++i;
      while (i < lines.length) {
        const end = lines[i].trim();
        if (end.startsWith(marker) && /^(?:`+|~+)$/.test(end)) break;
        i++;
      }
      // An incomplete response must not lose the tail or format it as prose.
      const code = lines.slice(i === lines.length ? start - 1 : start, i).join("\n");
      result.push(<pre key={result.length} tabIndex={0}><code>{code}</code></pre>);
      i++;
      continue;
    }
    const heading = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/.exec(line);
    if (heading) {
      flush();
      const Heading = headings[heading[1].length - 1];
      result.push(<Heading key={result.length}>{inline(heading[2])}</Heading>);
      i++;
      continue;
    }
    const first = item.exec(line);
    if (first) {
      flush();
      const List = first[2] ? "ol" : "ul";
      const items: React.ReactNode[] = [];
      while (i < lines.length) {
        const match = item.exec(lines[i]);
        if (!match || match[1] !== first[1] || !!match[2] !== !!first[2]) break;
        items.push(<li key={i} value={match[2] ? Number(match[2]) : undefined}>{inline(match[3])}</li>);
        i++;
      }
      result.push(<List key={result.length} className={first[1] ? "indented" : undefined}>{items}</List>);
      continue;
    }
    if (line.includes("|") && lines[i + 1]?.includes("---")) {
      const header = cells(line);
      const divider = cells(lines[i + 1]);
      if (header.length && header.length === divider.length && divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
        flush();
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length) {
          const row = cells(lines[i]);
          if (row.length !== header.length) break;
          rows.push(row);
          i++;
        }
        result.push(<div className="answerTable" key={result.length} tabIndex={0}>
          <table>
            <thead><tr>{header.map((cell, j) => <th scope="col" key={j}>{inline(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, j) => <tr key={j}>
              {row.map((cell, k) => <td key={k}>{inline(cell)}</td>)}
            </tr>)}</tbody>
          </table>
        </div>);
        continue;
      }
    }
    plain.push(line);
    i++;
  }
  flush();
  return result;
}

export function AnswerText({text}: {text: string}) {
  const content = React.useMemo(() => blocks(text), [text]);
  return <div className="answerText">{content}</div>;
}
