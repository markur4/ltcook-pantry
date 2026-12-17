/** Reads a PowerPoint presentation as Markdown, with one section for each slide. */
import { plural } from '../../code/outline.js';
import { plainLine, tableText, type Converted } from './converted.js';
import {
  attribute,
  elements,
  everyWithin,
  imagesIn,
  linkOf,
  linksOf,
  partXml,
  plainText,
  propertiesOf,
  within,
  type Parts,
  type Xml,
} from './office.js';

/** Fields that the program fills in on every slide. */
const REPEATED = new Set(['sldNum', 'dt', 'ftr', 'hdr']);

export function readSlides(parts: Parts, main: string): Converted {
  const presentation = partXml(parts, main);
  const links = linksOf(parts, main);
  const list = within(presentation, 'sldIdLst');
  const names = [...(list ? everyWithin(list, 'sldId') : [])].flatMap(
    (each) => links.get(linkOf(each) ?? '')?.target ?? [],
  );
  let tables = 0;
  const lines = names.flatMap((name, at) => {
    const slide = partXml(parts, name);
    if (!slide) return [];
    const shapes = [...everyWithin(slide, 'sp')];
    const title = shapes.find((each) => /^(?:title|ctrTitle)$/.test(kindOf(each) ?? ''));
    const hidden = attribute(elements(slide)[0] ?? slide, 'show') === '0' ? ' (hidden)' : '';
    const heading = title
      ? paragraphsOf(title)
          .map(({ text }) => text)
          .join(' ')
      : '';
    const frames = [...everyWithin(slide, 'tbl')].map((table) =>
      [...everyWithin(table, 'tr')].map((row) =>
        [...everyWithin(row, 'tc')].map((cell) =>
          paragraphsOf(cell)
            .map(({ text }) => text)
            .join(' '),
        ),
      ),
    );
    tables += frames.length;
    const notes = [...linksOf(parts, name).values()].find(({ kind }) => kind === 'notesSlide');
    const written = notes && partXml(parts, notes.target);
    const said = written ? bulletsOf([...everyWithin(written, 'sp')]) : [];
    return [
      `# Slide ${at + 1}${hidden}${heading ? `: ${heading}` : ''}`,
      '',
      ...bulletsOf(shapes.filter((each) => each !== title)),
      '',
      ...frames.flatMap((rows) => [...tableText(rows), '']),
      ...(said.length > 0 ? ['Notes:', '', ...said, ''] : []),
    ];
  });
  return {
    facts: [
      `PowerPoint presentation, ${plural(names.length, 'slide')}, ${plural(tables, 'table')}, ${plural(imagesIn(parts), 'image')}`,
      ...propertiesOf(parts),
    ],
    format: 'markdown',
    text: `${lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()}\n`,
  };
}

/** What a placeholder is for, such as `title`. */
function kindOf(shape: Xml): string | undefined {
  const place = within(shape, 'ph');
  return place && attribute(place, 'type');
}

const bulletsOf = (shapes: readonly Xml[]): string[] =>
  shapes
    .filter((each) => !REPEATED.has(kindOf(each) ?? ''))
    .flatMap(paragraphsOf)
    .map(({ text, level }) => `${'  '.repeat(level)}- ${plainLine(text)}`);

function paragraphsOf(shape: Xml): { text: string; level: number }[] {
  return [...everyWithin(shape, 'p')].flatMap((paragraph) => {
    const format = within(paragraph, 'pPr');
    const text = [...textsOf(paragraph)].join('').replace(/\s+/g, ' ').trim();
    return text ? [{ text, level: Number((format && attribute(format, 'lvl')) ?? 0) }] : [];
  });
}

function* textsOf(parent: Xml): Generator<string> {
  for (const each of elements(parent)) {
    if (each.name === 't') yield plainText(each);
    else if (each.name === 'br') yield ' ';
    else yield* textsOf(each);
  }
}
