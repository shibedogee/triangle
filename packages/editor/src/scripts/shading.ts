/** Colors and completions for WGSL and GLSL. */
import { completeFromList } from '@codemirror/autocomplete';
import { LanguageSupport, StreamLanguage } from '@codemirror/language';
import { GLSL_FUNCTIONS, GLSL_KEYWORDS, GLSL_TYPES } from '@triangle/shaders';

interface Words {
  readonly keywords: readonly string[];
  readonly types: readonly string[];
  readonly functions: readonly string[];
  /** Whether a comment can have others inside. */
  readonly nested: boolean;
  /** What begins with this is said about the code. */
  readonly meta: RegExp;
}

/** What the engine adds to both. */
const HELP = ['picture', 'pictureSize'];

function shading(name: string, { keywords, types, functions, nested, meta }: Words): LanguageSupport {
  const own = [...functions, ...HELP];
  const words = new Map<string, string>([...keywords.map((each) => [each, 'keyword'] as const), ...types.map((each) => [each, 'type'] as const), ...own.map((each) => [each, 'variableName.function'] as const), ['true', 'atom'], ['false', 'atom']]);
  const language = StreamLanguage.define<{ comment: number; depth: number }>({
    name,
    startState: () => ({ comment: 0, depth: 0 }),
    token(stream, state) {
      if (state.comment > 0) {
        if (stream.match('*/')) state.comment -= 1;
        else if (nested && stream.match('/*')) state.comment += 1;
        else stream.next();
        return 'comment';
      }
      if (stream.eatSpace()) return null;
      if (stream.match('//')) { stream.skipToEnd(); return 'comment'; }
      if (stream.match('/*')) { state.comment = 1; return 'comment'; }
      if (stream.match(meta)) return 'meta';
      if (stream.match(/^(0x[\da-f]+[iu]?|(\d+\.?\d*|\.\d+)(e[+-]?\d+)?[fhiu]?)/i)) return 'number';
      const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
      if (word) return words.get(word[0]) ?? (stream.match(/^\s*\(/, false) ? 'variableName.function' : /^[A-Z][a-z]/.test(word[0]) ? 'type' : null);
      const letter = stream.next();
      if (letter === '{' || letter === '(') state.depth += 1;
      else if (letter === '}' || letter === ')') state.depth -= 1;
      return null;
    },
    languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } }, closeBrackets: { brackets: ['(', '[', '{'] }, indentOnInput: /^\s*\}$/ },
    indent: (state, after, { unit }) => Math.max(state.depth - (/^\s*[})]/.test(after) ? 1 : 0), 0) * unit,
  });
  return new LanguageSupport(language, language.data.of({
    autocomplete: completeFromList([...keywords.map((label) => ({ label, type: 'keyword' })), ...types.map((label) => ({ label, type: 'type' })), ...own.map((label) => ({ label, type: 'function' }))]),
  }));
}

export const wgsl = shading('wgsl', {
  keywords: 'alias break case const const_assert continue continuing default diagnostic discard else enable fn for if let loop override requires return struct switch var while'.split(' '),
  types: 'bool f16 f32 i32 u32 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u mat2x2f mat3x3f mat4x4f vec2 vec3 vec4 mat2x2 mat3x3 mat4x4 array atomic ptr sampler texture_2d'.split(' '),
  functions: 'abs acos all any asin atan atan2 ceil clamp cos cosh cross degrees determinant distance dot dpdx dpdy exp exp2 faceForward floor fract fwidth inverseSqrt length log log2 max min mix modf normalize pow radians reflect refract round saturate select sign sin sinh smoothstep sqrt step tan tanh textureDimensions textureLoad textureSample textureSampleLevel transpose trunc'.split(' '),
  nested: true, meta: /^@\w+/,
});

export const glsl = shading('glsl', { keywords: GLSL_KEYWORDS, types: GLSL_TYPES, functions: GLSL_FUNCTIONS, nested: false, meta: /^#[ \t]*\w+/ });
