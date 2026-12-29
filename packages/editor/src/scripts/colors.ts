/** The colors of code, which are the same in all languages. */
import { HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';

export const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.self], color: '#B79CFF' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: '#4CC9F0' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: '#7BC96F' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#FFB224' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#8A92A6', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.function(tags.definition(tags.variableName)), tags.function(tags.definition(tags.propertyName)), tags.meta], color: '#FFD580' },
  { tag: tags.invalid, color: '#FF8A8A' },
]);

/** Names of Incline, once the types are known. What a game has made itself stays plain. */
export const API_COLORS = { class: '#4CC9F0', function: '#FFD580', property: '#9AD5EC' } as const;
