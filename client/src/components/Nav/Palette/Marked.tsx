import { Fragment } from 'react';
import { segments } from './match';

/** A label with the parts that answer the query marked. The marks change neither weight nor
 *  spacing, so joined Persian letters stay joined across them. */
export default function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {segments(text, query).map((part, index) =>
        part.hit ? (
          <mark key={index} className="bg-accent-primary/20 rounded-xs text-inherit">
            {part.text}
          </mark>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
