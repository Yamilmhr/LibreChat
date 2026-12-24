import { BuilderElement } from 'docx';
import type { XmlComponent } from 'docx';

/** One element of WordprocessingML or OMML that the `docx` package has no class for. */
export function element(
  name: string,
  children: readonly XmlComponent[] = [],
  attributes: Record<string, string> = {},
): XmlComponent {
  const entries = Object.entries(attributes).map(([key, value]) => [key, { key, value }]);
  return new BuilderElement<Record<string, string>>({
    name,
    children,
    ...(entries.length > 0 ? { attributes: Object.fromEntries(entries) } : {}),
  });
}
