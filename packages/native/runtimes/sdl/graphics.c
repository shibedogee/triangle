/*
 * TriangleGraphics with wgpu. The engine hands over a frame as a whole: one buffer, passes and draws. Here each
 * pass becomes a render pass, and what it needs is made once and kept: a pipeline for each program, way of
 * blending and kind of target, and bind groups for the textures that were used together.
 *
 * License: MIT-0
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "runtime.h"
#include "wgpu.h"

#define COUNT(list) (sizeof(list) / sizeof(*(list)))
#define GROUPS 4
#define BLENDS 5
/* Textures and the window, each with one sample for each pixel or with SAMPLES. */
#define TARGETS 4
#define SAMPLES 4
#define BUCKETS 256
/* Frames after which a bind group that nobody used is thrown away. */
#define FORGOTTEN 300
#define TEXTURE_FORMAT WGPUTextureFormat_RGBA8Unorm

typedef struct Texture {
  WGPUTexture texture;
  WGPUTextureView view;
  uint32_t width, height;
  bool smooth, repeats, drawable;
  /* What passes draw on if its pixels have several samples, or NULL. */
  WGPUTexture samples;
  WGPUTextureView samples_view;
  /* Tells apart textures that had the same number one after the other. */
  uint32_t serial;
} Texture;

/* The bindings in one group. The numbers are places in the lists of the program, sorted by binding. */
typedef struct Group {
  WGPUBindGroupLayout layout;
  uint32_t uniform_count, texture_count;
  uint8_t uniforms[TRIANGLE_UNIFORMS];
  uint8_t textures[TRIANGLE_TEXTURES];
} Group;

typedef struct Program {
  bool used;
  char *name, *vertex_entry, *fragment_entry;
  WGPUShaderModule vertex, fragment;
  WGPUPipelineLayout layout;
  WGPURenderPipeline pipelines[BLENDS][TARGETS];
  Group groups[GROUPS];
  uint32_t group_count;
  TriangleBinding uniforms[TRIANGLE_UNIFORMS], textures[TRIANGLE_TEXTURES];
  WGPUVertexAttribute attributes[2][16];
  uint32_t attribute_counts[2], strides[2];
  uint32_t serial;
} Program;

typedef struct Bound {
  struct Bound *next;
  WGPUBindGroup group;
  uint32_t used_at;
  /* Program, group, buffer and textures. */
  uint32_t key[3 + TRIANGLE_TEXTURES];
} Bound;

static struct {
  SDL_Window *window;
  WGPUInstance instance;
  WGPUSurface surface;
  WGPUAdapter adapter;
  WGPUDevice device;
  WGPUQueue queue;
  WGPULimits limits;
  WGPUSurfaceConfiguration configuration;
  WGPUSampler samplers[2][2];
  char name[128];
  bool is_configured, is_lost;

  WGPUBuffer buffer;
  uint64_t buffer_size;
  uint32_t buffer_serial;

  Texture *textures;
  uint32_t texture_count;
  Program *programs;
  uint32_t program_count;
  uint32_t serials;
  Bound *bound[BUCKETS];
  uint32_t frame;

  /* Those of the window, if it has any. */
  WGPUTexture window_samples;
  WGPUTextureView window_samples_view;
} g;

static WGPUStringView view_of(const char *text) { return (WGPUStringView){text, WGPU_STRLEN}; }

static void copy_view(char *to, size_t size, WGPUStringView from) {
  size_t length = from.data == NULL ? 0 : from.length == WGPU_STRLEN ? strlen(from.data) : from.length;
  if (length >= size) length = size - 1;
  if (length > 0) memcpy(to, from.data, length);
  to[length] = 0;
}

/* ------------------------------------------------------------------------------------------ graphics card */

static void on_adapter(WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView message, void *result, void *unused) {
  (void)message, (void)unused;
  if (status == WGPURequestAdapterStatus_Success) *(WGPUAdapter *)result = adapter;
}

static void on_device(WGPURequestDeviceStatus status, WGPUDevice device, WGPUStringView message, void *result, void *unused) {
  (void)unused;
  if (status == WGPURequestDeviceStatus_Success) {
    *(WGPUDevice *)result = device;
    return;
  }
  char text[512];
  copy_view(text, sizeof text, message);
  write_line(TRIANGLE_WARNING, text);
}

static void on_error(WGPUDevice const *device, WGPUErrorType type, WGPUStringView message, void *a, void *b) {
  (void)device, (void)type, (void)a, (void)b;
  char text[2048];
  copy_view(text, sizeof text, message);
  write_line(TRIANGLE_PROBLEM, text);
}

static void on_lost(WGPUDevice const *device, WGPUDeviceLostReason reason, WGPUStringView message, void *a, void *b) {
  (void)device, (void)a, (void)b;
  if (reason == WGPUDeviceLostReason_Destroyed) return;
  char text[512];
  copy_view(text, sizeof text, message);
  write_line(TRIANGLE_PROBLEM, text);
  g.is_lost = true;
}

#if !defined(SDL_PLATFORM_WINDOWS)
/* OpenGL only finds a driver for the window if it knows the connection to the screen from the start. */
static WGPUNativeDisplayHandle display_of(SDL_Window *window) {
  SDL_PropertiesID properties = SDL_GetWindowProperties(window);
  WGPUNativeDisplayHandle display = {.type = WGPUNativeDisplayHandleType_None};
  void *wayland = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_WAYLAND_DISPLAY_POINTER, NULL);
  void *x11 = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, NULL);
  if (wayland != NULL) {
    display.type = WGPUNativeDisplayHandleType_Wayland;
    display.data.wayland.display = wayland;
  } else if (x11 != NULL) {
    display.type = WGPUNativeDisplayHandleType_Xlib;
    display.data.xlib.display = x11;
    display.data.xlib.screen = (int)SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_SCREEN_NUMBER, 0);
  }
  return display;
}
#endif

static WGPUSurface make_surface(WGPUInstance instance, SDL_Window *window) {
  SDL_PropertiesID properties = SDL_GetWindowProperties(window);
  WGPUSurfaceDescriptor surface = {0};
#if defined(SDL_PLATFORM_WINDOWS)
  WGPUSurfaceSourceWindowsHWND source = {.chain = {.sType = WGPUSType_SurfaceSourceWindowsHWND}};
  source.hwnd = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_WIN32_HWND_POINTER, NULL);
  source.hinstance = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_WIN32_INSTANCE_POINTER, NULL);
  surface.nextInChain = &source.chain;
#else
  WGPUSurfaceSourceWaylandSurface wayland = {.chain = {.sType = WGPUSType_SurfaceSourceWaylandSurface}};
  WGPUSurfaceSourceXlibWindow x11 = {.chain = {.sType = WGPUSType_SurfaceSourceXlibWindow}};
  wayland.display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_WAYLAND_DISPLAY_POINTER, NULL);
  wayland.surface = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_WAYLAND_SURFACE_POINTER, NULL);
  x11.display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, NULL);
  x11.window = (uint64_t)SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0);
  if (wayland.surface != NULL) surface.nextInChain = &wayland.chain;
  else if (x11.display != NULL) surface.nextInChain = &x11.chain;
  else return NULL;
#endif
  return wgpuInstanceCreateSurface(instance, &surface);
}

static void release_card(void) {
  if (g.queue != NULL) wgpuQueueRelease(g.queue);
  if (g.device != NULL) wgpuDeviceRelease(g.device);
  if (g.adapter != NULL) wgpuAdapterRelease(g.adapter);
  if (g.surface != NULL) wgpuSurfaceRelease(g.surface);
  if (g.instance != NULL) wgpuInstanceRelease(g.instance);
  g.queue = NULL, g.device = NULL, g.adapter = NULL, g.surface = NULL, g.instance = NULL;
}

/* `any` also takes a driver that draws without a graphics card, which is slow. */
static bool open_card(WGPUInstanceBackend backend, bool any) {
  WGPUInstanceExtras extras = {.chain = {.sType = (WGPUSType)WGPUSType_InstanceExtras}, .backends = backend};
#if !defined(SDL_PLATFORM_WINDOWS)
  extras.displayHandle = display_of(g.window);
#endif
  WGPUInstanceDescriptor instance = {.nextInChain = &extras.chain};
  g.instance = wgpuCreateInstance(&instance);
  if (g.instance == NULL) return false;
  g.surface = make_surface(g.instance, g.window);
  /* SDL can also work without a screen, for tests. */
  if (g.surface == NULL && SDL_strcmp(SDL_GetCurrentVideoDriver(), "offscreen") != 0) return false;

  WGPURequestAdapterOptions wanted = {
      .featureLevel = WGPUFeatureLevel_Core, .powerPreference = WGPUPowerPreference_HighPerformance, .compatibleSurface = g.surface};
  WGPURequestAdapterCallbackInfo adapter = {.mode = WGPUCallbackMode_AllowProcessEvents, .callback = on_adapter, .userdata1 = &g.adapter};
  wgpuInstanceRequestAdapter(g.instance, &wanted, adapter);
  if (g.adapter == NULL) return false;
  WGPUAdapterInfo info = {0};
  wgpuAdapterGetInfo(g.adapter, &info);
  char card[96];
  copy_view(card, sizeof card, info.device);
  snprintf(g.name, sizeof g.name, "%s, %s", info.backendType == WGPUBackendType_Vulkan ? "Vulkan" : "OpenGL", card);
  bool is_real = info.adapterType != WGPUAdapterType_CPU;
  wgpuAdapterInfoFreeMembers(info);
  if (!is_real && !any) return false;

  wgpuAdapterGetLimits(g.adapter, &g.limits);
  g.limits.nextInChain = NULL;
  WGPUDeviceDescriptor device = {.label = view_of("Triangle"), .requiredLimits = &g.limits};
  device.deviceLostCallbackInfo = (WGPUDeviceLostCallbackInfo){.mode = WGPUCallbackMode_AllowSpontaneous, .callback = on_lost};
  device.uncapturedErrorCallbackInfo = (WGPUUncapturedErrorCallbackInfo){.callback = on_error};
  WGPURequestDeviceCallbackInfo answer = {.mode = WGPUCallbackMode_AllowProcessEvents, .callback = on_device, .userdata1 = &g.device};
  wgpuAdapterRequestDevice(g.adapter, &device, answer);
  if (g.device == NULL) return false;
  g.queue = wgpuDeviceGetQueue(g.device);
  return true;
}

/* A real graphics card first, whichever way it can be reached. */
static bool find_card(const char *wanted) {
  static const WGPUInstanceBackend backends[] = {1 << 0, 1 << 1};
  static const char *names[] = {"vulkan", "opengl"};
  for (int any = wanted != NULL; any < 2; any++) {
    for (size_t i = 0; i < COUNT(backends); i++) {
      if (wanted != NULL && SDL_strcasecmp(wanted, names[i]) != 0) continue;
      if (open_card(backends[i], any != 0)) return true;
      release_card();
    }
  }
  return false;
}

/* The colors of a game are written as they are, so a format that changes them is the last choice. */
static bool choose_format(void) {
  g.configuration.format = TEXTURE_FORMAT;
  if (g.surface == NULL) return true;
  WGPUSurfaceCapabilities can = {0};
  if (wgpuSurfaceGetCapabilities(g.surface, g.adapter, &can) != WGPUStatus_Success || can.formatCount == 0) return false;
  WGPUTextureFormat format = can.formats[0];
  for (size_t i = can.formatCount; i-- > 0;) {
    if (can.formats[i] == WGPUTextureFormat_BGRA8Unorm || can.formats[i] == WGPUTextureFormat_RGBA8Unorm) format = can.formats[i];
  }
  WGPUCompositeAlphaMode alpha = WGPUCompositeAlphaMode_Auto;
  for (size_t i = 0; i < can.alphaModeCount; i++) {
    if (can.alphaModes[i] == WGPUCompositeAlphaMode_Opaque) alpha = WGPUCompositeAlphaMode_Opaque;
  }
  wgpuSurfaceCapabilitiesFreeMembers(can);
  g.configuration = (WGPUSurfaceConfiguration){.device = g.device, .format = format, .usage = WGPUTextureUsage_RenderAttachment,
                                               .alphaMode = alpha, .presentMode = WGPUPresentMode_Fifo};
  return true;
}

static void configure(uint32_t width, uint32_t height) {
  uint32_t most = g.limits.maxTextureDimension2D;
  g.configuration.width = width < most ? width : most;
  g.configuration.height = height < most ? height : most;
  g.is_configured = g.surface != NULL && width > 0 && height > 0;
  if (g.is_configured) wgpuSurfaceConfigure(g.surface, &g.configuration);
}

static void describe(void *user, TriangleGraphicsInfo *info) {
  (void)user;
  info->shaders = TRIANGLE_WGSL;
  info->largest_texture = g.limits.maxTextureDimension2D;
  info->uniform_step = g.limits.minUniformBufferOffsetAlignment;
  SDL_strlcpy(info->name, g.name, sizeof info->name);
}

static void resize(void *user, uint32_t width, uint32_t height) {
  (void)user;
  if (width != g.configuration.width || height != g.configuration.height) configure(width, height);
}

/* ----------------------------------------------------------------------------------------------- textures */

/* The first empty place in a list, which grows when there is none. */
#define PLACE_IN(list, count, is_free)                                                                               \
  uint32_t place = 0;                                                                                                \
  while (place < count && !(is_free)) place++;                                                                       \
  if (place == count) {                                                                                              \
    uint32_t more = count == 0 ? 64 : count * 2;                                                                     \
    void *grown = realloc(list, more * sizeof *list);                                                                \
    if (grown == NULL) return 0;                                                                                     \
    list = grown;                                                                                                    \
    memset(list + count, 0, (more - count) * sizeof *list);                                                          \
    count = more;                                                                                                    \
  }

static Texture *texture_at(uint32_t number) {
  return number > 0 && number <= g.texture_count && g.textures[number - 1].texture != NULL ? &g.textures[number - 1] : NULL;
}

/* Lets go of bind groups with a texture, a program or a buffer that is gone, or of those that are old. */
static void forget(uint32_t serial, bool old) {
  for (size_t i = 0; i < BUCKETS; i++) {
    for (Bound **link = &g.bound[i]; *link != NULL;) {
      Bound *bound = *link;
      bool goes = old && g.frame - bound->used_at > FORGOTTEN;
      for (size_t k = 0; k < COUNT(bound->key) && !goes; k++) goes = k != 1 && serial != 0 && bound->key[k] == serial;
      if (!goes) {
        link = &bound->next;
        continue;
      }
      *link = bound->next;
      wgpuBindGroupRelease(bound->group);
      free(bound);
    }
  }
}

static void destroy_texture(void *user, uint32_t number) {
  (void)user;
  Texture *texture = texture_at(number);
  if (texture == NULL) return;
  forget(texture->serial, false);
  wgpuTextureViewRelease(texture->view);
  wgpuTextureRelease(texture->texture);
  if (texture->samples_view != NULL) wgpuTextureViewRelease(texture->samples_view);
  if (texture->samples != NULL) wgpuTextureRelease(texture->samples);
  *texture = (Texture){0};
}

/* What passes draw on before the average goes into a texture. */
static WGPUTexture make_samples(uint32_t width, uint32_t height, WGPUTextureFormat format) {
  WGPUTextureDescriptor descriptor = {.usage = WGPUTextureUsage_RenderAttachment, .dimension = WGPUTextureDimension_2D, .size = {width, height, 1},
                                      .format = format, .mipLevelCount = 1, .sampleCount = SAMPLES};
  return wgpuDeviceCreateTexture(g.device, &descriptor);
}

static uint32_t create_texture(void *user, const TriangleTextureDef *def) {
  (void)user;
  if (def->width == 0 || def->height == 0 || def->width > g.limits.maxTextureDimension2D || def->height > g.limits.maxTextureDimension2D) return 0;
  PLACE_IN(g.textures, g.texture_count, g.textures[place].texture == NULL)
  WGPUTextureDescriptor descriptor = {
      .usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | (def->drawable ? WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc : 0),
      .dimension = WGPUTextureDimension_2D, .size = {def->width, def->height, 1}, .format = TEXTURE_FORMAT, .mipLevelCount = 1, .sampleCount = 1};
  WGPUTexture texture = wgpuDeviceCreateTexture(g.device, &descriptor);
  if (texture == NULL) return 0;
  g.textures[place] = (Texture){
      .texture = texture, .view = wgpuTextureCreateView(texture, NULL), .width = def->width, .height = def->height,
      .smooth = def->smooth, .repeats = def->repeats, .drawable = def->drawable, .serial = ++g.serials};
  if (def->drawable && def->samples > 1) {
    WGPUTexture samples = g.textures[place].samples = make_samples(def->width, def->height, TEXTURE_FORMAT);
    if (samples == NULL) return destroy_texture(NULL, place + 1), 0;
    g.textures[place].samples_view = wgpuTextureCreateView(samples, NULL);
  }
  if (def->pixels != NULL) {
    WGPUTexelCopyTextureInfo to = {.texture = texture, .aspect = WGPUTextureAspect_All};
    WGPUTexelCopyBufferLayout layout = {.bytesPerRow = def->width * 4, .rowsPerImage = def->height};
    wgpuQueueWriteTexture(g.queue, &to, def->pixels, (size_t)def->width * def->height * 4, &layout, &descriptor.size);
  }
  return place + 1;
}

static void on_mapped(WGPUMapAsyncStatus status, WGPUStringView message, void *result, void *unused) {
  (void)message, (void)unused;
  *(int *)result = status == WGPUMapAsyncStatus_Success ? 1 : -1;
}

static bool read_texture(void *user, uint32_t number, uint32_t width, uint32_t height, void *pixels) {
  (void)user;
  Texture *texture = texture_at(number);
  if (texture == NULL || !texture->drawable || width > texture->width || height > texture->height) return false;
  uint32_t row = (width * 4 + 255) & ~255u;
  WGPUBufferDescriptor descriptor = {.usage = WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst, .size = (uint64_t)row * height};
  WGPUBuffer buffer = wgpuDeviceCreateBuffer(g.device, &descriptor);
  if (buffer == NULL) return false;
  WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(g.device, NULL);
  WGPUTexelCopyTextureInfo from = {.texture = texture->texture, .aspect = WGPUTextureAspect_All};
  WGPUTexelCopyBufferInfo to = {.layout = {.bytesPerRow = row, .rowsPerImage = height}, .buffer = buffer};
  WGPUExtent3D size = {width, height, 1};
  wgpuCommandEncoderCopyTextureToBuffer(encoder, &from, &to, &size);
  WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, NULL);
  wgpuQueueSubmit(g.queue, 1, &commands);
  wgpuCommandBufferRelease(commands);
  wgpuCommandEncoderRelease(encoder);

  int state = 0;
  WGPUBufferMapCallbackInfo mapped = {.mode = WGPUCallbackMode_AllowProcessEvents, .callback = on_mapped, .userdata1 = &state};
  wgpuBufferMapAsync(buffer, WGPUMapMode_Read, 0, descriptor.size, mapped);
  while (state == 0 && !g.is_lost) wgpuDevicePoll(g.device, true, NULL);
  const uint8_t *bytes = state == 1 ? wgpuBufferGetConstMappedRange(buffer, 0, descriptor.size) : NULL;
  for (uint32_t y = 0; bytes != NULL && y < height; y++) memcpy((uint8_t *)pixels + (size_t)y * width * 4, bytes + (size_t)y * row, width * 4);
  if (bytes != NULL) wgpuBufferUnmap(buffer);
  wgpuBufferRelease(buffer);
  return bytes != NULL;
}

/* ----------------------------------------------------------------------------------------------- programs */

static WGPUBlendState blend_of(uint32_t blend) {
  const WGPUBlendOperation add = WGPUBlendOperation_Add;
  const WGPUBlendFactor one = WGPUBlendFactor_One, rest = WGPUBlendFactor_OneMinusSrcAlpha;
  WGPUBlendState state = {{add, one, rest}, {add, one, rest}};
  if (blend == TRIANGLE_BLEND_ADD) state.color.dstFactor = one;
  if (blend == TRIANGLE_BLEND_MULTIPLY) state.color.srcFactor = WGPUBlendFactor_Dst;
  if (blend == TRIANGLE_BLEND_SCREEN) state.color.dstFactor = WGPUBlendFactor_OneMinusSrc;
  if (blend == TRIANGLE_BLEND_ERASE) state.color.srcFactor = state.alpha.srcFactor = WGPUBlendFactor_Zero;
  return state;
}

static WGPURenderPipeline pipeline_of(Program *program, uint32_t blend, bool for_window, bool has_samples) {
  WGPURenderPipeline *kept = &program->pipelines[blend][for_window + 2 * has_samples];
  if (*kept != NULL) return *kept;
  WGPUVertexBufferLayout buffers[2];
  size_t count = 0;
  for (size_t i = 0; i < 2; i++) {
    if (program->attribute_counts[i] == 0) continue;
    buffers[count++] = (WGPUVertexBufferLayout){.stepMode = i == 0 ? WGPUVertexStepMode_Vertex : WGPUVertexStepMode_Instance,
                                                .arrayStride = program->strides[i],
                                                .attributeCount = program->attribute_counts[i],
                                                .attributes = program->attributes[i]};
  }
  WGPUBlendState state = blend_of(blend);
  WGPUColorTargetState target = {.format = for_window ? g.configuration.format : TEXTURE_FORMAT, .blend = &state, .writeMask = WGPUColorWriteMask_All};
  WGPUFragmentState fragment = {.module = program->fragment, .entryPoint = view_of(program->fragment_entry), .targetCount = 1, .targets = &target};
  WGPURenderPipelineDescriptor pipeline = {
      .label = view_of(program->name), .layout = program->layout,
      .vertex = {.module = program->vertex, .entryPoint = view_of(program->vertex_entry), .bufferCount = count, .buffers = buffers},
      .primitive = {.topology = WGPUPrimitiveTopology_TriangleList, .frontFace = WGPUFrontFace_CCW, .cullMode = WGPUCullMode_None},
      .multisample = {.count = has_samples ? SAMPLES : 1, .mask = 0xffffffff}, .fragment = &fragment};
  return *kept = wgpuDeviceCreateRenderPipeline(g.device, &pipeline);
}

typedef struct Problem {
  char *text;
  size_t size;
  bool found;
} Problem;

static void on_problem(WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message, void *result, void *unused) {
  (void)status, (void)unused;
  Problem *problem = result;
  if (type == WGPUErrorType_NoError || problem->found) return;
  problem->found = true;
  copy_view(problem->text, problem->size, message);
}

static WGPUShaderModule shader_of(const char *name, const char *code) {
  WGPUShaderSourceWGSL source = {.chain = {.sType = WGPUSType_ShaderSourceWGSL}, .code = view_of(code)};
  WGPUShaderModuleDescriptor module = {.nextInChain = &source.chain, .label = view_of(name)};
  return wgpuDeviceCreateShaderModule(g.device, &module);
}

/* Sorts the bindings into their groups, by their numbers. */
static bool sort_bindings(Program *program, const TriangleProgramDef *def) {
  for (uint32_t i = 0; i < def->uniform_count + def->texture_count; i++) {
    bool is_uniform = i < def->uniform_count;
    uint32_t place = is_uniform ? i : i - def->uniform_count;
    const TriangleBinding *all = is_uniform ? program->uniforms : program->textures;
    if (all[place].group >= GROUPS) return false;
    Group *group = &program->groups[all[place].group];
    uint8_t *list = is_uniform ? group->uniforms : group->textures;
    uint32_t *count = is_uniform ? &group->uniform_count : &group->texture_count;
    uint32_t at = (*count)++;
    for (; at > 0 && all[list[at - 1]].binding > all[place].binding; at--) list[at] = list[at - 1];
    list[at] = (uint8_t)place;
    if (program->group_count <= all[place].group) program->group_count = all[place].group + 1;
  }
  return true;
}

static void make_layouts(Program *program) {
  WGPUBindGroupLayout layouts[GROUPS];
  for (uint32_t i = 0; i < program->group_count; i++) {
    Group *group = &program->groups[i];
    WGPUBindGroupLayoutEntry entries[TRIANGLE_UNIFORMS + 2 * TRIANGLE_TEXTURES] = {0};
    size_t count = 0;
    for (uint32_t k = 0; k < group->uniform_count; k++) {
      const TriangleBinding *uniform = &program->uniforms[group->uniforms[k]];
      entries[count++] = (WGPUBindGroupLayoutEntry){
          .binding = uniform->binding, .visibility = WGPUShaderStage_Vertex | WGPUShaderStage_Fragment,
          .buffer = {.type = WGPUBufferBindingType_Uniform, .hasDynamicOffset = true, .minBindingSize = uniform->more}};
    }
    for (uint32_t k = 0; k < group->texture_count; k++) {
      const TriangleBinding *texture = &program->textures[group->textures[k]];
      entries[count++] = (WGPUBindGroupLayoutEntry){
          .binding = texture->binding, .visibility = WGPUShaderStage_Fragment,
          .texture = {.sampleType = WGPUTextureSampleType_Float, .viewDimension = WGPUTextureViewDimension_2D}};
      if (texture->more == TRIANGLE_NO_SAMPLER) continue;
      entries[count++] = (WGPUBindGroupLayoutEntry){
          .binding = texture->more, .visibility = WGPUShaderStage_Fragment, .sampler = {.type = WGPUSamplerBindingType_Filtering}};
    }
    WGPUBindGroupLayoutDescriptor descriptor = {.entryCount = count, .entries = entries};
    layouts[i] = group->layout = wgpuDeviceCreateBindGroupLayout(g.device, &descriptor);
  }
  WGPUPipelineLayoutDescriptor descriptor = {.bindGroupLayoutCount = program->group_count, .bindGroupLayouts = layouts};
  program->layout = wgpuDeviceCreatePipelineLayout(g.device, &descriptor);
}

static void release_program(Program *program) {
  for (size_t i = 0; i < BLENDS * TARGETS; i++) {
    WGPURenderPipeline pipeline = program->pipelines[i / TARGETS][i % TARGETS];
    if (pipeline != NULL) wgpuRenderPipelineRelease(pipeline);
  }
  if (program->layout != NULL) wgpuPipelineLayoutRelease(program->layout);
  for (size_t i = 0; i < GROUPS; i++) {
    if (program->groups[i].layout != NULL) wgpuBindGroupLayoutRelease(program->groups[i].layout);
  }
  if (program->vertex != NULL) wgpuShaderModuleRelease(program->vertex);
  if (program->fragment != NULL && program->fragment != program->vertex) wgpuShaderModuleRelease(program->fragment);
  SDL_free(program->name), SDL_free(program->vertex_entry), SDL_free(program->fragment_entry);
  *program = (Program){0};
}

static uint32_t create_program(void *user, const TriangleProgramDef *def, char *error, size_t error_size) {
  (void)user;
  static const WGPUVertexFormat formats[] = {WGPUVertexFormat_Float32x2, WGPUVertexFormat_Float32x4, WGPUVertexFormat_Unorm8x4, WGPUVertexFormat_Uint16x2};
  PLACE_IN(g.programs, g.program_count, !g.programs[place].used)
  Program *program = &g.programs[place];
  *program = (Program){.used = true, .serial = ++g.serials, .strides = {def->corner_size, def->instance_size}};
  program->name = SDL_strdup(def->name), program->vertex_entry = SDL_strdup(def->vertex_entry), program->fragment_entry = SDL_strdup(def->fragment_entry);
  bool fits = def->uniform_count <= TRIANGLE_UNIFORMS && def->texture_count <= TRIANGLE_TEXTURES && def->attribute_count <= 16;
  if (fits) {
    memcpy(program->uniforms, def->uniforms, def->uniform_count * sizeof *def->uniforms);
    memcpy(program->textures, def->textures, def->texture_count * sizeof *def->textures);
    for (uint32_t i = 0; i < def->attribute_count; i++) {
      const TriangleAttribute *attribute = &def->attributes[i];
      uint32_t which = attribute->per_instance;
      if (attribute->format >= COUNT(formats)) fits = false;
      else program->attributes[which][program->attribute_counts[which]++] =
          (WGPUVertexAttribute){.format = formats[attribute->format], .offset = attribute->offset, .shaderLocation = i};
    }
  }
  if (!fits || !sort_bindings(program, def)) {
    SDL_strlcpy(error, "The shader has more inputs than this runtime takes", error_size);
    release_program(program);
    return 0;
  }

  Problem problem = {.text = error, .size = error_size};
  wgpuDevicePushErrorScope(g.device, WGPUErrorFilter_Validation);
  program->vertex = shader_of(def->name, def->vertex);
  program->fragment = strcmp(def->vertex, def->fragment) == 0 ? program->vertex : shader_of(def->name, def->fragment);
  make_layouts(program);
  pipeline_of(program, TRIANGLE_BLEND_NORMAL, false, false);
  WGPUPopErrorScopeCallbackInfo answer = {.mode = WGPUCallbackMode_AllowProcessEvents, .callback = on_problem, .userdata1 = &problem};
  wgpuDevicePopErrorScope(g.device, answer);
  if (!problem.found) return place + 1;
  release_program(program);
  return 0;
}

static void destroy_program(void *user, uint32_t number) {
  (void)user;
  if (number == 0 || number > g.program_count || !g.programs[number - 1].used) return;
  forget(g.programs[number - 1].serial, false);
  release_program(&g.programs[number - 1]);
}

/* ------------------------------------------------------------------------------------------------ drawing */

static WGPUBindGroup bind_group_of(const Program *program, uint32_t which, const TriangleDraw *draw) {
  const Group *group = &program->groups[which];
  Texture *textures[TRIANGLE_TEXTURES];
  uint32_t key[3 + TRIANGLE_TEXTURES] = {program->serial, which, group->uniform_count > 0 ? g.buffer_serial : 0};
  uint32_t hash = 2166136261u;
  for (uint32_t i = 0; i < group->texture_count; i++) {
    textures[i] = texture_at(draw->textures[group->textures[i]]);
    if (textures[i] == NULL) return NULL;
    key[3 + i] = textures[i]->serial;
  }
  for (size_t i = 0; i < COUNT(key); i++) hash = (hash ^ key[i]) * 16777619u;
  Bound **bucket = &g.bound[(hash ^ hash >> 16) % BUCKETS];
  for (Bound *bound = *bucket; bound != NULL; bound = bound->next) {
    if (memcmp(bound->key, key, sizeof key) != 0) continue;
    bound->used_at = g.frame;
    return bound->group;
  }

  WGPUBindGroupEntry entries[TRIANGLE_UNIFORMS + 2 * TRIANGLE_TEXTURES] = {0};
  size_t count = 0;
  for (uint32_t i = 0; i < group->uniform_count; i++) {
    const TriangleBinding *uniform = &program->uniforms[group->uniforms[i]];
    entries[count++] = (WGPUBindGroupEntry){.binding = uniform->binding, .buffer = g.buffer, .size = uniform->more};
  }
  for (uint32_t i = 0; i < group->texture_count; i++) {
    const TriangleBinding *texture = &program->textures[group->textures[i]];
    entries[count++] = (WGPUBindGroupEntry){.binding = texture->binding, .textureView = textures[i]->view};
    if (texture->more != TRIANGLE_NO_SAMPLER) entries[count++] = (WGPUBindGroupEntry){.binding = texture->more, .sampler = g.samplers[textures[i]->repeats][textures[i]->smooth]};
  }
  WGPUBindGroupDescriptor descriptor = {.layout = group->layout, .entryCount = count, .entries = entries};
  Bound *bound = calloc(1, sizeof *bound);
  if (bound == NULL) return NULL;
  *bound = (Bound){.next = *bucket, .group = wgpuDeviceCreateBindGroup(g.device, &descriptor), .used_at = g.frame};
  memcpy(bound->key, key, sizeof key);
  *bucket = bound;
  return bound->group;
}

static void draw_one(WGPURenderPassEncoder pass, const TriangleDraw *draw, bool for_window, bool has_samples, WGPURenderPipeline *current) {
  if (draw->program == 0 || draw->program > g.program_count || draw->blend >= BLENDS || draw->index_count == 0 || draw->instance_count == 0) return;
  Program *program = &g.programs[draw->program - 1];
  if (!program->used) return;
  WGPUBindGroup groups[GROUPS];
  for (uint32_t i = 0; i < program->group_count; i++) {
    if ((groups[i] = bind_group_of(program, i, draw)) == NULL) return;
  }
  WGPURenderPipeline pipeline = pipeline_of(program, draw->blend, for_window, has_samples);
  if (pipeline == NULL) return;
  if (pipeline != *current) wgpuRenderPassEncoderSetPipeline(pass, *current = pipeline);
  for (uint32_t i = 0; i < program->group_count; i++) {
    uint32_t offsets[TRIANGLE_UNIFORMS];
    const Group *group = &program->groups[i];
    for (uint32_t k = 0; k < group->uniform_count; k++) offsets[k] = draw->uniforms[group->uniforms[k]];
    wgpuRenderPassEncoderSetBindGroup(pass, i, groups[i], group->uniform_count, offsets);
  }
  uint32_t slot = 0;
  if (program->attribute_counts[0] > 0) wgpuRenderPassEncoderSetVertexBuffer(pass, slot++, g.buffer, draw->corners, WGPU_WHOLE_SIZE);
  if (program->attribute_counts[1] > 0) wgpuRenderPassEncoderSetVertexBuffer(pass, slot++, g.buffer, draw->instances, WGPU_WHOLE_SIZE);
  wgpuRenderPassEncoderSetIndexBuffer(pass, g.buffer, WGPUIndexFormat_Uint32, draw->indices, (uint64_t)draw->index_count * 4);
  wgpuRenderPassEncoderDrawIndexed(pass, draw->index_count, draw->instance_count, 0, 0, 0);
}

static bool upload(const TriangleFrame *frame) {
  if (frame->data_size == 0) return true;
  if (frame->data_size > g.buffer_size) {
    uint64_t size = g.buffer_size == 0 ? 1 << 20 : g.buffer_size;
    while (size < frame->data_size) size *= 2;
    if (g.buffer != NULL) {
      forget(g.buffer_serial, false);
      wgpuBufferRelease(g.buffer);
    }
    WGPUBufferDescriptor buffer = {.usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_Index | WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, .size = size};
    g.buffer = wgpuDeviceCreateBuffer(g.device, &buffer);
    if (g.buffer == NULL) return g.buffer_size = 0, false;
    g.buffer_size = size;
    g.buffer_serial = ++g.serials;
  }
  wgpuQueueWriteBuffer(g.queue, g.buffer, 0, frame->data, frame->data_size);
  return true;
}

/* The picture that the window shows next. There is none while it has no size. */
static WGPUTexture next_picture(void) {
  for (int attempt = 0; attempt < 2 && g.is_configured; attempt++) {
    WGPUSurfaceTexture next = {0};
    wgpuSurfaceGetCurrentTexture(g.surface, &next);
    if (next.status == WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal || next.status == WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal) return next.texture;
    if (next.texture != NULL) wgpuTextureRelease(next.texture);
    if (next.status == WGPUSurfaceGetCurrentTextureStatus_Timeout || next.status == WGPUSurfaceGetCurrentTextureStatus_Error) return NULL;
    configure(g.configuration.width, g.configuration.height);
  }
  return NULL;
}

static void drop_window_samples(void) {
  if (g.window_samples_view != NULL) wgpuTextureViewRelease(g.window_samples_view);
  if (g.window_samples != NULL) wgpuTextureRelease(g.window_samples);
  g.window_samples_view = NULL;
  g.window_samples = NULL;
}

/* What passes draw on for the window, or NULL if that is the window itself. */
static WGPUTextureView window_samples_of(const TriangleFrame *frame) {
  uint32_t width = g.configuration.width, height = g.configuration.height;
  WGPUTexture now = g.window_samples;
  if (frame->samples > 1 && now != NULL && wgpuTextureGetWidth(now) == width && wgpuTextureGetHeight(now) == height) return g.window_samples_view;
  drop_window_samples();
  if (frame->samples <= 1) return NULL;
  g.window_samples = make_samples(width, height, g.configuration.format);
  return g.window_samples_view = g.window_samples == NULL ? NULL : wgpuTextureCreateView(g.window_samples, NULL);
}

static bool draw_frame(void *user, const TriangleFrame *frame) {
  (void)user;
  if (g.is_lost) return false;
  if (++g.frame % FORGOTTEN == 0) forget(0, true);
  if (!upload(frame)) return false;
  WGPUTexture picture = frame->shows ? next_picture() : NULL;
  WGPUTextureView window = picture == NULL ? NULL : wgpuTextureCreateView(picture, NULL);
  WGPUTextureView window_samples = window == NULL ? NULL : window_samples_of(frame);
  bool is_fresh = true;

  WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(g.device, NULL);
  for (uint32_t i = 0; i < frame->pass_count; i++) {
    const TrianglePass *pass = &frame->passes[i];
    const Texture *target = texture_at(pass->target);
    WGPUTextureView view = pass->target == 0 ? window : target == NULL || !target->drawable ? NULL : target->view;
    if (view == NULL) continue;
    WGPUTextureView samples = pass->target == 0 ? window_samples : target->samples_view;
    uint32_t width = pass->target == 0 ? g.configuration.width : target->width, height = pass->target == 0 ? g.configuration.height : target->height;
    bool clears = pass->clears != 0 || (pass->target == 0 && is_fresh);
    if (pass->target == 0) is_fresh = false;
    WGPURenderPassColorAttachment color = {
        .view = samples != NULL ? samples : view, .resolveTarget = samples != NULL ? view : NULL, .depthSlice = WGPU_DEPTH_SLICE_UNDEFINED, .loadOp = clears ? WGPULoadOp_Clear : WGPULoadOp_Load, .storeOp = WGPUStoreOp_Store,
        .clearValue = pass->clears != 0 ? (WGPUColor){pass->color[0], pass->color[1], pass->color[2], pass->color[3]} : (WGPUColor){0, 0, 0, 1}};
    WGPURenderPassDescriptor descriptor = {.colorAttachmentCount = 1, .colorAttachments = &color};
    WGPURenderPassEncoder encoded = wgpuCommandEncoderBeginRenderPass(encoder, &descriptor);
    if (pass->width > 0 && pass->height > 0 && pass->x + pass->width <= width && pass->y + pass->height <= height) {
      WGPURenderPipeline current = NULL;
      wgpuRenderPassEncoderSetViewport(encoded, (float)pass->x, (float)pass->y, (float)pass->width, (float)pass->height, 0, 1);
      wgpuRenderPassEncoderSetScissorRect(encoded, pass->x, pass->y, pass->width, pass->height);
      for (uint32_t k = 0; k < pass->draw_count; k++) draw_one(encoded, &frame->draws[pass->first_draw + k], pass->target == 0, samples != NULL, &current);
    }
    wgpuRenderPassEncoderEnd(encoded);
    wgpuRenderPassEncoderRelease(encoded);
  }
  WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, NULL);
  wgpuQueueSubmit(g.queue, 1, &commands);
  wgpuCommandBufferRelease(commands);
  wgpuCommandEncoderRelease(encoder);
  if (picture != NULL) {
    wgpuSurfacePresent(g.surface);
    wgpuTextureViewRelease(window);
    wgpuTextureRelease(picture);
  }
  return !g.is_lost;
}

/* ---------------------------------------------------------------------------------------------- beginning */

const TriangleGraphics *graphics_open(SDL_Window *window, const char *wanted) {
  static const TriangleGraphics graphics = {
      .size = sizeof graphics, .describe = describe, .resize = resize, .create_texture = create_texture, .destroy_texture = destroy_texture,
      .create_program = create_program, .destroy_program = destroy_program, .draw = draw_frame, .read_texture = read_texture};
  g.window = window;
  if (!find_card(wanted) || !choose_format()) {
    graphics_close();
    return NULL;
  }
  int width = 0, height = 0;
  SDL_GetWindowSizeInPixels(window, &width, &height);
  configure((uint32_t)width, (uint32_t)height);
  for (int i = 0; i < 4; i++) {
    bool smooth = i % 2 == 1, repeats = i / 2 == 1;
    WGPUAddressMode beyond = repeats ? WGPUAddressMode_Repeat : WGPUAddressMode_ClampToEdge;
    WGPUFilterMode filter = smooth ? WGPUFilterMode_Linear : WGPUFilterMode_Nearest;
    WGPUSamplerDescriptor sampler = {
        .addressModeU = beyond, .addressModeV = beyond, .addressModeW = beyond,
        .magFilter = filter, .minFilter = filter, .mipmapFilter = WGPUMipmapFilterMode_Nearest, .lodMaxClamp = 32, .maxAnisotropy = 1};
    g.samplers[repeats][smooth] = wgpuDeviceCreateSampler(g.device, &sampler);
  }
  write_line(TRIANGLE_INFO, g.name);
  return &graphics;
}

void graphics_close(void) {
  g.frame += FORGOTTEN + 1;
  forget(0, true);
  drop_window_samples();
  for (uint32_t i = 0; i < g.texture_count; i++) destroy_texture(NULL, i + 1);
  for (uint32_t i = 0; i < g.program_count; i++) destroy_program(NULL, i + 1);
  free(g.textures);
  free(g.programs);
  for (int i = 0; i < 4; i++) {
    if (g.samplers[i / 2][i % 2] != NULL) wgpuSamplerRelease(g.samplers[i / 2][i % 2]);
  }
  if (g.buffer != NULL) wgpuBufferRelease(g.buffer);
  if (g.is_configured) wgpuSurfaceUnconfigure(g.surface);
  release_card();
  memset(&g, 0, sizeof g);
}
