import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { IMAGE } from './images';
import { NoteImage } from './NoteImage';
import { C } from './theme';

type Props = {
  text: string;
  onLink: (name: string) => void;
  onTag: (tag: string) => void;
  onToggle: (lineIndex: number) => void;
  /** Skip a first heading that just repeats the note title. */
  hideTitle?: string;
  onRemoveImage?: (lineIndex: number, name: string) => void;
};

/** Splits off a leading YAML frontmatter block. */
export function splitFrontmatter(text: string) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { props: [] as [string, string][], body: text, offset: 0 };
  const props = m[1]
    .split('\n')
    .map((l) => l.match(/^([\w-]+):\s*(.*)$/))
    .filter(Boolean)
    .map((x) => [x![1], x![2]] as [string, string]);
  return { props, body: text.slice(m[0].length), offset: m[0].split('\n').length - 1 };
}

const INLINE = /(\[\[[^\]]+\]\]|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|#[A-Za-z][\w/-]*)/g;

function Inline({ text, onLink, onTag }: { text: string; onLink: Props['onLink']; onTag: Props['onTag'] }) {
  const parts = text.split(INLINE).filter((p) => p !== undefined && p !== '');
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('[[')) {
          const [target, alias] = p.slice(2, -2).split('|');
          return (
            <Text key={i} style={s.link} onPress={() => onLink(target)}>
              {alias ?? target}
            </Text>
          );
        }
        if (p.startsWith('**')) return <Text key={i} style={s.bold}>{p.slice(2, -2)}</Text>;
        if (p.startsWith('`')) return <Text key={i} style={s.inlineCode}>{p.slice(1, -1)}</Text>;
        if (/^\*[^*]/.test(p)) return <Text key={i} style={s.italic}>{p.slice(1, -1)}</Text>;
        if (/^#[\w/-]+$/.test(p))
          return (
            <Text key={i} style={s.tag} onPress={() => onTag(p)}>
              {p}
            </Text>
          );
        return <Text key={i}>{p}</Text>;
      })}
    </>
  );
}

export function Markdown({ text, onLink, onTag, onToggle, hideTitle, onRemoveImage }: Props) {
  const [allProps, setAllProps] = useState(false);
  const { props, body, offset } = splitFrontmatter(text);
  const lines = body.split('\n');
  const out: React.ReactNode[] = [];
  let code: string[] | null = null;
  let seenContent = false;

  if (props.length)
    out.push(
      <View key="fm" style={s.props}>
        <Pressable onPress={() => setAllProps(!allProps)} hitSlop={8} accessibilityRole="button" accessibilityState={{ expanded: allProps }}>
          <Text style={s.propsHead}>{allProps ? 'Hide details' : 'Details'}</Text>
        </Pressable>
        {allProps && props.map(([k, v]) => (
          <Text key={k} style={s.prop}>
            <Text style={s.propKey}>{k}  </Text>
            {v}
          </Text>
        ))}
      </View>,
    );

  lines.forEach((line, i) => {
    const idx = i + offset;
    if (line.startsWith('```')) {
      if (code) {
        out.push(<Text key={idx} style={s.codeBlock}>{code.join('\n')}</Text>);
        code = null;
      } else code = [];
      return;
    }
    if (code) return void code.push(line);
    const inl = (t: string) => <Inline text={t} onLink={onLink} onTag={onTag} />;

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    const first = !seenContent && line.trim() !== '';
    if (line.trim()) seenContent = true;
    if (first && h && hideTitle && h[2].trim().toLowerCase() === hideTitle.toLowerCase()) return;
    if (h) return void out.push(<Text key={idx} style={[s.h, s[`h${Math.min(h[1].length, 3)}` as 'h1']]}>{inl(h[2])}</Text>);

    const task = line.match(/^(\s*)[-*] \[( |x|X)\] ?(.*)$/);
    if (task) {
      const done = task[2] !== ' ';
      return void out.push(
        <Pressable key={idx} style={[s.row, { paddingLeft: task[1].length * 8 }]} onPress={() => onToggle(idx)} hitSlop={6}>
          <View style={[s.box, done && s.boxDone]}>{done && <Text style={s.tick}>✓</Text>}</View>
          <Text style={[s.p, s.flex, done && s.done]}>{inl(task[3])}</Text>
        </Pressable>,
      );
    }

    if (line.includes('![[') && line.search(IMAGE) >= 0) {
      // Text, picture, text, picture…
      line.split(IMAGE).forEach((part, j) => {
        if (j % 2) out.push(<NoteImage key={`${idx}-${j}`} name={part.trim()} onRemove={onRemoveImage && (() => onRemoveImage(idx, part))} />);
        else if (part.trim()) out.push(<Text key={`${idx}-${j}`} style={s.p}>{inl(part.trim())}</Text>);
      });
      return;
    }

    const li = line.match(/^(\s*)([-*]|\d+\.) (.*)$/);
    if (li)
      return void out.push(
        <View key={idx} style={[s.row, { paddingLeft: li[1].length * 8 }]}>
          <Text style={s.bullet}>{/\d/.test(li[2]) ? li[2] : '•'}</Text>
          <Text style={[s.p, s.flex]}>{inl(li[3])}</Text>
        </View>,
      );

    if (line.startsWith('>'))
      return void out.push(<Text key={idx} style={[s.p, s.quote]}>{inl(line.replace(/^>\s?/, ''))}</Text>);
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) return void out.push(<View key={idx} style={s.hr} />);
    if (/^<!--.*-->$/.test(line.trim())) return;
    if (!line.trim()) return void out.push(<View key={idx} style={{ height: 8 }} />);
    out.push(<Text key={idx} style={s.p}>{inl(line)}</Text>);
  });
  if (code) out.push(<Text key="code-end" style={s.codeBlock}>{(code as string[]).join('\n')}</Text>);
  return <View>{out}</View>;
}

const s = StyleSheet.create({
  p: { color: C.text, fontSize: 17, lineHeight: 26 },
  flex: { flex: 1 },
  h: { color: C.text, fontWeight: '700', marginTop: 12, marginBottom: 4 },
  h1: { fontSize: 26 },
  h2: { fontSize: 21 },
  h3: { fontSize: 18 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  link: { color: '#ffffff', fontWeight: '600', textDecorationLine: 'underline', textDecorationColor: '#666' },
  tag: { color: '#d0d0d0', backgroundColor: '#1a1a1a' },
  inlineCode: { fontFamily: 'monospace', backgroundColor: C.code, color: C.text },
  codeBlock: { fontFamily: 'monospace', backgroundColor: C.code, color: C.text, padding: 10, borderRadius: 8, marginVertical: 6, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 3 },
  bullet: { color: C.dim, fontSize: 17, lineHeight: 26, minWidth: 14 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: C.dim, marginTop: 3, alignItems: 'center', justifyContent: 'center' },
  boxDone: { backgroundColor: '#fff', borderColor: '#fff' },
  tick: { color: '#000', fontSize: 14, fontWeight: '700' },
  done: { color: C.dim, textDecorationLine: 'line-through' },
  quote: { borderLeftWidth: 2, borderLeftColor: C.faint, paddingLeft: 10, color: C.dim },
  hr: { height: 1, backgroundColor: C.line, marginVertical: 12 },
  props: { marginBottom: 14 },
  propsHead: { color: C.dim, fontSize: 14 },
  prop: { color: C.text, fontSize: 14, lineHeight: 24 },
  propKey: { color: C.dim, width: 90 },
});
