/** The words of GLSL ES 3.00, for names that have to be others, and for editors. */
const split = (words: string): readonly string[] => words.split(' ');

export const GLSL_KEYWORDS = split('break case centroid const continue default discard do else false flat for highp if in inout invariant layout lowp mediump out precision return smooth struct switch true uniform while');
export const GLSL_TYPES = split('bool bvec2 bvec3 bvec4 float int ivec2 ivec3 ivec4 mat2 mat2x2 mat2x3 mat2x4 mat3 mat3x2 mat3x3 mat3x4 mat4 mat4x2 mat4x3 mat4x4 sampler2D sampler2DArray sampler2DArrayShadow sampler2DShadow sampler3D samplerCube samplerCubeShadow uint uvec2 uvec3 uvec4 vec2 vec3 vec4 void');
export const GLSL_FUNCTIONS = split('abs acos acosh all any asin asinh atan atanh ceil clamp cos cosh cross dFdx dFdy degrees determinant distance dot equal exp exp2 faceforward floatBitsToInt floatBitsToUint floor fract fwidth greaterThan greaterThanEqual intBitsToFloat inverse inversesqrt isinf isnan length lessThan lessThanEqual log log2 matrixCompMult max min mix mod modf normalize not notEqual outerProduct pow radians reflect refract round roundEven sign sin sinh smoothstep sqrt step tan tanh texelFetch texelFetchOffset texture textureGrad textureLod textureOffset textureProj textureSize transpose trunc uintBitsToFloat');
/** They mean nothing yet, but nothing can be called so. */
const RESERVED = split('active asm atomic_uint attribute buffer cast class coherent common dvec2 dvec3 dvec4 enum extern external filter fixed fvec2 fvec3 fvec4 goto half hvec2 hvec3 hvec4 iimage2D image1D image2D image3D inline input interface isampler2D isampler3D long namespace noinline noperspective output packed partition patch public readonly resource restrict sample sampler1D sampler2DMS sampler2DRect short sizeof static subroutine superp template this typedef uimage2D union unsigned usampler2D usampler3D using varying volatile writeonly double main');

const WORDS: ReadonlySet<string> = new Set([...GLSL_KEYWORDS, ...GLSL_TYPES, ...GLSL_FUNCTIONS, ...RESERVED]);
/** Whether GLSL lets someone call something by this name. */
export const isGlslName = (name: string): boolean => /^[A-Za-z_]\w*$/.test(name) && !name.includes('__') && !name.startsWith('gl_') && !WORDS.has(name);
