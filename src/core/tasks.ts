import { HookType } from '@/types/enum';
import { type HookTask } from "./core";
import { makeSeededRandom, seededRandom } from '@/utils/base';
import {
  notify,
  drawNoiseTo2d,
  proxyUserAgentData,
  randomCanvasNoise,
  randomFontNoise, randomScreenSize
} from './utils';
import { longOffsetToMs, createLongOffsetFormatter } from '@/utils/timezone';
import { base64ToUint8Array } from '@/utils/array';

export const hookTasks: HookTask[] = [
  /**
   * iframe html hook
   * 静态iframe注入
   */
  {
    onEnable: ({ win, hookTarget }) => {
      if (!win) return;

      // 监听DOM初始化
      const observer = new MutationObserver((mutations) => {
        // if (mutations.length == 1) return;
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node.nodeName === 'IFRAME') {
              hookTarget(node)
            }
          }
        }
      });
      observer.observe(win.document.documentElement, { childList: true, subtree: true });

      const closeObserver = () => {
        observer.disconnect()
        win.removeEventListener('DOMContentLoaded', closeObserver, { capture: true })
        win.removeEventListener('load', closeObserver, { capture: true })
      }
      win.addEventListener('DOMContentLoaded', closeObserver, { capture: true })
      win.addEventListener('load', closeObserver, { capture: true })
    },
  },

  /**
   * iframe script hook
   * 动态iframe注入
   */
  {
    onEnable: ({ win, hookTarget, useProxy, useSetterProxy }) => {
      if (!win) return;

      const mem = new WeakSet()

      const handler = {
        apply(target: any, thisArg: any, args: any) {
          const res: any = Reflect.apply(target, thisArg, args);
          const fs = thisArg.getElementsByTagName ?
            thisArg.getElementsByTagName('iframe') :
            thisArg.querySelectorAll?.('iframe');
          if (fs?.length) {
            for (const f of fs) {
              !mem.has(f) && hookTarget(f) && mem.add(f);
            }
          }
          return res;
        }
      }

      const pnKeys = ['append', 'prepend', 'replaceChildren'] as const

      useProxy(win.Node.prototype, [
        'appendChild', 'insertBefore', 'replaceChild'
      ], handler);
      useProxy(win.Element.prototype, [
        ...pnKeys, 'insertAdjacentElement', 'insertAdjacentHTML',
        'before', 'after', 'replaceWith', 'setHTMLUnsafe',
      ], handler);
      useProxy(win.Document.prototype, [
        ...pnKeys,
      ], handler);
      useProxy(win.ShadowRoot.prototype, [
        ...pnKeys, 'setHTMLUnsafe',
      ], handler);

      useSetterProxy(win.Element.prototype, ['innerHTML', 'outerHTML'], handler);
      useSetterProxy(win.ShadowRoot.prototype, ['innerHTML'], handler);
    }
  },

  /**
   * Worker
   */
  {
    onEnable: ({ win, conf, useProxy, makeScript }) => {
      if (!win) return;

      const blobMap = new Map<string, Blob>();

      useProxy(win.URL, 'createObjectURL', {
        apply(target, thisArg: URL, args: any) {
          const blob = args[0]
          if (blob instanceof Blob) {
            const url = Reflect.apply(target, thisArg, args);
            blobMap.set(url, blob);
            return url;
          }
          return Reflect.apply(target, thisArg, args)
        }
      })

      useProxy(win.URL, 'revokeObjectURL', {
        apply(target, thisArg: URL, args: any) {
          const url = args[0]
          blobMap.delete(url)
          return Reflect.apply(target, thisArg, args)
        }
      })

      let tsURLLookup: WeakMap<TrustedScriptURL, TrustedTypePolicy>
      if (win.TrustedTypePolicy) {
        tsURLLookup = new WeakMap()
        useProxy(win.TrustedTypePolicy.prototype, 'createScriptURL', {
          apply(target, thisArg: TrustedTypePolicy, args: any) {
            const res = Reflect.apply(target, thisArg, args);
            tsURLLookup.set(res, thisArg);
            return res;
          }
        })
      }

      function createScriptUrl(url: string) {
        if (url.toString().startsWith('blob:')) {
          const injected = makeScript();
          if (injected == null) return url;

          const blobScript = blobMap.get(url.toString());
          if (blobScript) {
            const blob = new Blob([
              `(function(){${injected}})();`, blobScript,
            ], { type: 'application/javascript' });
            return URL.createObjectURL(blob);
          }
        }
        return url;
      }

      {
        const makeHandler = (name: string) => ({
          construct(target: any, args: any, newTarget: any) {
            notify('other.worker.' + name)
            const url = args[0];

            if (win.TrustedScriptURL && url instanceof win.TrustedScriptURL && tsURLLookup) {
              const ttp = tsURLLookup.get(url);
              if (ttp) {
                args[0] = ttp.createScriptURL(
                  createScriptUrl(url.toString())
                );
              }
            } else if (typeof url === 'string' || url instanceof URL) {
              args[0] = createScriptUrl(url.toString());
            }

            return Reflect.construct(target, args, newTarget) as Worker;
          }
        })
        useProxy(win, 'Worker', makeHandler('web'));
        useProxy(win, 'SharedWorker', makeHandler('shared'));
      }

      {
        const isDisabled = conf.fp.other.serviceWorker.type === HookType.disabled;
        useProxy(win.ServiceWorkerContainer.prototype, 'register', {
          apply(target, thisArg, args) {
            notify('other.worker.service')
            if (isDisabled) {
              return Promise.reject(
                new DOMException("Service workers are disabled", "SecurityError")
              );
            }
            return Reflect.apply(target, thisArg, args);
          }
        });
      }
    }
  },

  /**
   * Navigator
   */
  {
    condition: ({ conf, isDefault }) => !isDefault(Object.values(conf.fp.navigator)),
    onEnable: (ctx) => {
      const { gthis, conf, useDisownKeys, useHookMode, useGetterProxy } = ctx;
      const fps = conf.fp.navigator;

      useDisownKeys(gthis.navigator, [
        'userAgent', 'appVersion', 'platform', 'userAgentData' as any, 'language', 'languages', 'hardwareConcurrency',
      ]);

      const prototype = (gthis.Navigator ?? gthis.WorkerNavigator).prototype;

      /* userAgent & userAgentData */
      const uaInfo = useHookMode(fps.clientHints).value;
      if (uaInfo != null) {
        if (uaInfo.ua != null) {
          useGetterProxy([prototype, gthis.navigator], [
            'userAgent', 'appVersion', 'platform',
          ], (key, getter) => {
            const value = uaInfo.ua[key]
            if (value == null) return;
            return {
              apply(target, thisArg: Navigator, args: any) {
                notify('weak.' + key)
                return value;
              }
            }
          })
        }
        if (uaInfo.uaData != null) {
          useGetterProxy([prototype, gthis.navigator], ('userAgentData' as any), (_, getter) => ({
            apply(target, thisArg: Navigator, args: any) {
              notify('weak.userAgentData')
              const result = getter.call(thisArg)
              return proxyUserAgentData(ctx, result, uaInfo);
            }
          }))
        }
      }

      /* other */
      useGetterProxy([prototype, gthis.navigator], [
        'languages', 'hardwareConcurrency',
      ], (key, getter) => {
        const value: any = useHookMode(fps[key] as any).value
        if (value == null) return;
        return {
          apply(target, thisArg: Navigator, args: any) {
            notify('weak.' + key)
            return value;
          }
        }
      })

      {
        const value = useHookMode(fps.languages).value?.[0]
        value != null && useGetterProxy([prototype, gthis.navigator], 'language', {
          apply(target, thisArg: Navigator, args: any) {
            notify('weak.languages')
            return value;
          }
        })
      }
    },
  },

  /**
   * Screen
   */
  {
    condition: ({ conf, isDefault }) => !isDefault(Object.values(conf.fp.screen)),
    onEnable: ({ win, conf, useDisownKeys, useHookMode, useGetterProxy }) => {
      if (!win) return;

      const fps = conf.fp.screen;
      const ws = win.screen;

      useDisownKeys(win.screen, [
        'colorDepth', 'pixelDepth', 'width', 'height', 'availWidth', 'availHeight',
      ]);

      /* Screen Depth */
      const depth = useHookMode(fps.depth).value
      if (depth) {
        const tasks: { [key in keyof Screen]?: number } = {
          'colorDepth': depth?.color,
          'pixelDepth': depth?.pixel,
        }
        useGetterProxy([win.Screen.prototype, win.screen],
          Object.keys(tasks) as (keyof Screen)[],
          (key, getter) => {
            const num = tasks[key]
            if (num == null) return;
            return {
              apply(target, thisArg: Screen, args: any) {
                notify('weak.' + key)
                return num;
              }
            }
          });
      }

      /* Screen Size */
      {
        const { value, seed } = useHookMode(fps.size)
        const size: any =
          seed != null ? randomScreenSize(ws, seed) :
            value != null ? value :
              null;

        if (size) {
          if (size.width != null) size.availWidth = size.width - (ws.width - ws.availWidth);
          if (size.height != null) size.availHeight = size.height - (ws.height - ws.availHeight);

          useGetterProxy([win.Screen.prototype, ws], [
            'width', 'height', 'availWidth', 'availHeight'
          ], (key, getter) => {
            const num = size[key]
            if (num == null) return;
            return {
              apply(target, thisArg: Screen, args: any) {
                notify('weak.' + key)
                return num;
              }
            }
          })
        }
      }

    },
  },

  /**
   * Canvas 2d
   */
  {
    condition: ({ conf }) => conf.fp.other.canvas.type !== HookType.default,
    onEnable: (ctx) => {
      const { win, conf, useSeed, useProxy } = ctx;
      if (!win) return;

      /* getContext */
      useProxy(win.HTMLCanvasElement.prototype, 'getContext', {
        apply: (target, thisArg, args: Parameters<typeof HTMLCanvasElement.prototype.getContext>) => {
          if (args[0] === '2d') {
            const option = args[1] ?? {};
            option.willReadFrequently = true;
            args[1] = option
          }
          return target.apply(thisArg, args);
        }
      })

      /* getImageData */
      {
        const seed = useSeed(conf.fp.other.canvas)
        if (seed != null) {
          const noise = randomCanvasNoise(seed)
          useProxy(win.CanvasRenderingContext2D.prototype, 'getImageData', {
            apply: (target, thisArg: CanvasRenderingContext2D, args: Parameters<typeof CanvasRenderingContext2D.prototype.getImageData>) => {
              notify('strong.canvas')
              return drawNoiseTo2d(ctx, noise, thisArg, ...args);
            }
          })
        }
      }
    },
  },

  /**
   * Canvas WebGL
   */
  {
    condition: ({ conf }) => conf.fp.other.webgl.type !== HookType.default,
    onEnable: ({ gthis, conf, useSeed, useProxy }) => {
      const seed = useSeed(conf.fp.other.webgl)
      if (seed != null) {
        const fragColorRegex = /gl_FragColor\s*=\s*([\s\S]+?);/;
        const paramRegex = /[,+\-*/()]/;

        const randGen = makeSeededRandom(seed, 1e-2, 1e-5);
        const randFn = () => randGen().toFixed(5);

        const vecOffset = `vec4(${randFn()},${randFn()},${randFn()},0)`;

        const handler = {
          apply: (target: any, thisArg: WebGLRenderingContext | WebGL2RenderingContext, args: any) => {
            notify('strong.webgl')

            const source = args[1]
            if (source && typeof source === 'string') {
              args[1] = source.replace(fragColorRegex, (match, expr: string) => {
                const tokens = expr.split(paramRegex).map(v => v.trim());
                const constantCount = tokens.filter(v => !isNaN(parseFloat(v))).length;

                if (constantCount >= 3) {
                  return match;
                } else {
                  return `gl_FragColor = ${vecOffset} + (${expr});`;
                }
              });
            }

            return Reflect.apply(target, thisArg, args);
          }
        }
        useProxy(gthis.WebGLRenderingContext.prototype, 'shaderSource', handler)
        useProxy(gthis.WebGL2RenderingContext.prototype, 'shaderSource', handler)
      }
    },
  },

  /**
   * WebGL GPU 参数信息
   */
  {
    condition: ({ conf, isDefault }) => !isDefault(conf.fp.normal.gpuInfo),
    onEnable: ({ gthis, conf, useHookMode, useProxy }) => {
      const fps = conf.fp.normal

      let ex: WEBGL_debug_renderer_info | null

      /* Report: Parameter */
      const info = useHookMode(fps.gpuInfo).value
      if (info) {
        const handler = {
          apply: (target: any, thisArg: WebGLRenderingContext, args: any) => {
            if (!ex) ex = thisArg.getExtension('WEBGL_debug_renderer_info');
            if (ex) {
              if (args[0] === ex.UNMASKED_VENDOR_WEBGL) {
                notify('weak.gpuInfo')
                // 模拟调用
                if (info.vendor && target.apply(thisArg, args)) {
                  return info.vendor;
                }
              } else if (args[0] === ex.UNMASKED_RENDERER_WEBGL) {
                notify('weak.gpuInfo')
                if (info.renderer && target.apply(thisArg, args)) {
                  return info.renderer;
                }
              }
            }
            return target.apply(thisArg, args);
          }
        }
        useProxy(gthis.WebGLRenderingContext.prototype, 'getParameter', handler);
        useProxy(gthis.WebGL2RenderingContext.prototype, 'getParameter', handler);
      }
    }
  },

  /**
   * Canvas Base
   */
  {
    condition: ({ conf }) => conf.fp.other.canvas.type !== HookType.default,
    onEnable: (ctx) => {
      const { gthis, win, conf, useSeed, useProxy } = ctx;

      const seedCanvas = useSeed(conf.fp.other.canvas);

      const noiseCanvas = seedCanvas == null ? null : randomCanvasNoise(seedCanvas);

      const handler = {
        apply: (target: Function, thisArg: OffscreenCanvas | HTMLCanvasElement, args: any) => {
          /* 2d */
          if (noiseCanvas) {
            const c2d = thisArg.getContext('2d');
            if (c2d) {
              notify('strong.canvas');
              drawNoiseTo2d(
                ctx, noiseCanvas, c2d as any,
                0, 0, thisArg.width, thisArg.height
              );
              return Reflect.apply(target, thisArg, args);
            }
          }
          return Reflect.apply(target, thisArg, args);
        }
      }

      useProxy(gthis.OffscreenCanvas.prototype, 'convertToBlob', handler);

      if (win) {
        useProxy(win.HTMLCanvasElement.prototype, ['toDataURL', 'toBlob'], handler);
      }
    },
  },

  /**
   * Audio
   * 音频指纹
   */
  {
    condition: ({ conf }) => conf.fp.other.audio.type !== HookType.default,
    onEnable: ({ win, conf, useSeed, useProxy, useGetterProxy }) => {
      if (!win) return;

      const seed = useSeed(conf.fp.other.audio)
      if (seed == null) return;

      const mem = new WeakSet()

      useProxy(win.AudioBuffer.prototype, 'getChannelData', {
        apply: (target, thisArg: AudioBuffer, args: Parameters<typeof AudioBuffer.prototype.getChannelData>) => {
          notify('strong.audio')
          const data = target.apply(thisArg, args)
          if (mem.has(data)) return data;

          const step = data.length > 2000 ? 100 : 20;
          for (let i = 0; i < data.length; i += step) {
            const v = data[i]
            if (v !== 0 && Math.abs(v) > 1e-7) {
              data[i] += seededRandom(seed + i) * 1e-7;
            }
          }

          mem.add(data)
          return data;
        }
      })

      useProxy(win.AudioBuffer.prototype, [
        'copyFromChannel', 'copyToChannel',
      ], {
        apply: (target, thisArg: AudioBuffer, args: any) => {
          const channel = args[1]
          if (channel != null) {
            thisArg.getChannelData(channel)
          }
          return target.apply(thisArg, args)
        }
      })

      const dcNoise = seededRandom(seed) * 1e-7;
      useGetterProxy(win.DynamicsCompressorNode.prototype, 'reduction', (_, getter) => ({
        apply(target, thisArg, args: any) {
          notify('strong.audio')
          const res = getter.call(thisArg);
          return (typeof res === 'number' && res !== 0) ? res + dcNoise : res;
        }
      }))

    },
  },

  /**
   * Timezone
   * 时区
   */
  {
    condition: ({ conf }) => conf.fp.other.timezone.type !== HookType.default,
    onEnable: ({ gthis, conf, logger, useHookMode, useProxy }) => {
      const tzValue = useHookMode(conf.fp.other.timezone).value
      if (!tzValue) return;

      if (tzValue.zone == null) {
        logger.warn('timezone zone is null')
        return;
      }

      if (tzValue.locales == null) {
        logger.warn('timezone locales is null')
        tzValue.locales = []
      }

      const systemFmt = createLongOffsetFormatter()
      const customFmt = createLongOffsetFormatter(tzValue.zone)

      const systemOffsetStr = systemFmt?.()
      const customOffsetStr = customFmt?.()

      if (systemFmt == null || customFmt == null || systemOffsetStr == null || customOffsetStr == null) {
        logger.warn('timezone customOffsetStr is null')
        return;
      }

      const systemOffsetMs = longOffsetToMs(systemOffsetStr);
      const customOffsetMs = longOffsetToMs(customOffsetStr);

      const getDiffMs = (date: Date) => {
        const c = customFmt(date);
        const s = systemFmt(date);
        const cMs = c ? longOffsetToMs(c) : customOffsetMs;
        const sMs = s ? longOffsetToMs(s) : systemOffsetMs;
        return cMs - sMs;
      }

      const _Date = gthis.Date;
      const _DateTimeFormat = gthis.Intl.DateTimeFormat;

      const dtFormatter = new _DateTimeFormat('en-US', {
        timeZone: tzValue.zone ?? 'Asia/Shanghai',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        fractionalSecondDigits: 3,
        hour12: false,
        timeZoneName: 'longOffset',
      })

      const weekdayShortToNumeric: Record<string, number> = {
        Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
      };

      const monthShortToNumeric: Record<string, number> = {
        Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
      };

      type TimeParts = Partial<Record<keyof Intl.DateTimeFormatPartTypesRegistry, string>>

      const getParts = (date: Date): TimeParts | undefined => {
        try {
          const plist = dtFormatter.formatToParts(date)
          return plist.reduce((acc: TimeParts, cur) => {
            acc[cur.type] = cur.value
            return acc
          }, {})
        } catch (e) { }
      }

      function isNumeric(v: any) {
        return !isNaN(v) && !isNaN(parseFloat(v));
      }

      const useCustomLocales = (locales?: Intl.LocalesArgument) => {
        if (!locales) return tzValue.locales;
        if (typeof locales === 'string') return [locales, ...tzValue.locales];
        if (Array.isArray(locales)) return [...locales, ...tzValue.locales];
      }

      /* DateTimeFormat */
      useProxy(gthis.Intl, 'DateTimeFormat', {
        construct: (target, args: Parameters<typeof Intl.DateTimeFormat>, newTarget) => {
          notify('weak.timezone')
          args[0] = useCustomLocales(args[0]);
          args[1] = Object.assign({ timeZone: tzValue.zone }, args[1]);
          return new target(...args)
        },
        apply: (target, thisArg: Intl.DateTimeFormat, args: Parameters<typeof Intl.DateTimeFormat>) => {
          notify('weak.timezone')
          args[0] = useCustomLocales(args[0]);
          args[1] = Object.assign({ timeZone: tzValue.zone }, args[1]);
          return target.apply(thisArg, args)
        },
      })

      /* Date */
      useProxy(gthis, 'Date', {
        construct: (target, args, newTarget) => {
          notify('weak.timezone')
          const raw = Reflect.construct(target, args, newTarget);

          if (typeof args[0] === 'string' && args[0].includes('/')) {
            return Reflect.construct(target, [raw.getTime() - getDiffMs(raw)], newTarget);
          }
          if (args[1] != null && isNumeric(args[1])) {
            return Reflect.construct(target, [raw.getTime() - getDiffMs(raw)], newTarget);
          }

          return raw;
        },
        apply: (target, thisArg: Date, args: Parameters<typeof Date>) => {
          return Reflect.construct(target, args).toString()
        }
      })

      /* Date getter */
      {
        type DateHandler = (parts: TimeParts, date: Date) => any

        const tasks: { [key in keyof Date]?: DateHandler } = {
          'getTimezoneOffset': (_, d) => {
            const c = customFmt(d);
            const cMs = c ? longOffsetToMs(c) : customOffsetMs;
            return -Math.trunc(cMs / 60000)
          },
          'toString': (p) => `${p.weekday} ${p.month} ${p.day?.padStart(2, '0')} ${p.year} ${p.hour?.padStart(2, '0')}:${p.minute?.padStart(2, '0')}:${p.second?.padStart(2, '0')} ${p.timeZoneName?.replace(':', '')}`,
          'toDateString': (p) => `${p.weekday} ${p.month} ${p.day?.padStart(2, '0')} ${p.year}`,
          'toTimeString': (p) => `${p.hour?.padStart(2, '0')}:${p.minute?.padStart(2, '0')}:${p.second?.padStart(2, '0')} ${p.timeZoneName?.replace(':', '')}`,
          'getHours': (p) => parseInt(p.hour ?? '0'),
          'getMinutes': (p) => parseInt(p.minute ?? '0'),
          'getSeconds': (p) => parseInt(p.second ?? '0'),
          'getFullYear': (p) => parseInt(p.year ?? '0'),
          'getDate': (p) => parseInt(p.day ?? '0'),
          'getMonth': (p) => monthShortToNumeric[p.month ?? ''] ?? 0,
          'getDay': (p) => weekdayShortToNumeric[p.weekday ?? ''] ?? 0,
        }

        useProxy(gthis.Date.prototype, Object.keys(tasks) as (keyof Date)[],
          (key) => {
            const task = tasks[key]
            return task && {
              apply: (target: any, thisArg: Date, args: Parameters<typeof Date.prototype.toString>) => {
                notify('weak.timezone')
                const parts = getParts(thisArg)
                if (parts) {
                  const res = task(parts, thisArg)
                  if (res != null) return res;
                }
                return Reflect.apply(target, thisArg, args)
              }
            }
          })
      }

      /* Date setter */
      useProxy(gthis.Date.prototype,
        ['setFullYear', 'setMonth', 'setDate', 'setHours', 'setMinutes', 'setSeconds'],
        {
          apply(target: any, thisArg: Date, args: any[]) {
            notify('weak.timezone');

            const diffMs = getDiffMs(thisArg)
            // to system
            const localDate = new _Date(thisArg.getTime() + diffMs);
            // set
            target.apply(localDate, args);
            // to custom
            const timeMs = localDate.getTime() - diffMs;
            thisArg.setTime(timeMs);

            return timeMs;
          }
        })

      /* toLocaleString */
      useProxy(gthis.Date.prototype, [
        'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'
      ], {
        apply: (target: any, thisArg: Date, args: Parameters<typeof Date.prototype.toLocaleString>) => {
          notify('weak.timezone')
          args[0] = useCustomLocales(args[0]);;
          args[1] = Object.assign({ timeZone: tzValue.zone }, args[1]);
          return target.apply(thisArg, args);
        }
      })
    },
  },

  /**
   * Webrtc
   */
  {
    condition: ({ conf }) => conf.fp.other.webrtc.type === HookType.disabled,
    onEnable: ({ win, useDisownKeys, useDefine }) => {
      if (!win) return;

      {
        const keys: any = [
          'mediaDevices', 'getUserMedia', 'mozGetUserMedia', 'webkitGetUserMedia',
        ]
        useDisownKeys(win.navigator, keys);
        useDisownKeys(win.Navigator.prototype, keys);
        useDefine([win.Navigator.prototype, win.navigator], keys, {
          value: undefined,
          enumerable: false,
        });
        useDefine(win.Navigator.prototype, keys, {
          value: undefined,
          enumerable: false,
        });
      }

      [
        'RTCDataChannel',
        'RTCIceCandidate',
        'RTCConfiguration',
        'MediaStreamTrack',
        'RTCPeerConnection',
        'RTCSessionDescription',
        'mozMediaStreamTrack',
        'mozRTCPeerConnection',
        'mozRTCSessionDescription',
        'webkitMediaStreamTrack',
        'webkitRTCPeerConnection',
        'webkitRTCSessionDescription',
      ].forEach((key) => {
        // @ts-ignore
        if (win[key]) win[key] = undefined;
      });
    },
  },

  /**
   * Fonts
   * 字体策略
   */
  {
    onEnable: ({ win, worker, conf, useHookMode, useProxy, useSetterProxy, useGetterProxy, newProxy }) => {
      const option = useHookMode(conf.fp.other.font)
      if (option.isDefault) return;

      const action = conf.action.fonts;
      if (action.supported.length === 0 || action.allowlist.length === 0) return;

      const quotesReg = /^['"]+|['"]+$/g
      const allowSet = new Set(action.allowlist.map(v => v.toLowerCase()));

      if (option.seed != null) {
        // random
        const randGen = makeSeededRandom(option.seed, 1, 0);
        for (const v of action.supported) {
          if (randGen() >= 0.1) {
            allowSet.add(v.toLowerCase());
          }
        }
      }

      const blocklist = action.supported.filter(v => !allowSet.has(v.toLowerCase()));

      /* DOM font metrics */
      if (win?.CSSStyleDeclaration) {
        const genericFamilies = new Set([
          'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy',
          'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace',
          'ui-rounded', 'math', 'emoji', 'fangsong',
        ]);
        const cssWideKeywords = new Set([
          'inherit', 'initial', 'unset', 'revert', 'revert-layer',
        ]);

        function splitFontFamilies(value: string) {
          const families: string[] = [];
          let start = 0;
          let quote = '';
          let escaped = false;

          for (let i = 0; i < value.length; i++) {
            const char = value[i];

            if (escaped) {
              escaped = false;
              continue;
            }
            if (char === '\\') {
              escaped = true;
              continue;
            }
            if (quote) {
              if (char === quote) quote = '';
              continue;
            }
            if (char === '"' || char === "'") {
              quote = char;
            } else if (char === ',') {
              families.push(value.slice(start, i).trim());
              start = i + 1;
            }
          }

          families.push(value.slice(start).trim());
          return families;
        }

        function filterFontFamilies(value: string) {
          const trimmed = value.trim();
          if (!trimmed || cssWideKeywords.has(trimmed.toLowerCase())) {
            return value;
          }

          const families = splitFontFamilies(value);
          const filtered = families.filter((family) => {
            if (!family) return false;

            // Keep CSS variables intact; their value is resolved by the browser.
            if (/^var\(/i.test(family)) return true;

            const name = family
              .replace(/^(['"])(.*)\1$/, '$2')
              .trim()
              .toLowerCase();

            return genericFamilies.has(name) || allowSet.has(name);
          });

          const result = filtered.length > 0 ? filtered.join(', ') : 'sans-serif';
          if (result !== value) notify('strong.fonts');
          return result;
        }

        const styleProto = win.CSSStyleDeclaration.prototype;

        useProxy(styleProto, 'setProperty', {
          apply(target, thisArg: CSSStyleDeclaration, args: Parameters<CSSStyleDeclaration['setProperty']>) {
            const property = typeof args[0] === 'string' ? args[0].toLowerCase() : '';
            const value = args[1];

            if (property === 'font-family' && typeof value === 'string') {
              args[1] = filterFontFamilies(value);
            }

            const result = Reflect.apply(target, thisArg, args);

            if (property === 'font' && typeof thisArg.fontFamily === 'string') {
              thisArg.fontFamily = filterFontFamilies(thisArg.fontFamily);
            }

            return result;
          }
        });

        /*
         * CSSStyleDeclaration exposes fontFamily/font as named properties in Chromium.
         * They are not ordinary own accessors, so useSetterProxy() cannot hook them.
         * Wrap the style getter and proxy the returned declaration instead.
         */
        const styleCache = new WeakMap<CSSStyleDeclaration, CSSStyleDeclaration>();
        const styleTargets = new WeakMap<object, CSSStyleDeclaration>();

        const wrapStyle = (style: CSSStyleDeclaration): CSSStyleDeclaration => {
          const cached = styleCache.get(style);
          if (cached) return cached;

          const methods = new Map<PropertyKey, Function>();
          let proxy: CSSStyleDeclaration;

          proxy = newProxy(style, {
            get(target, property) {
              const value = Reflect.get(target, property, target);
              if (typeof value !== 'function' || property === 'constructor') {
                return value;
              }

              const cachedMethod = methods.get(property);
              if (cachedMethod) return cachedMethod;

              const method = newProxy(value, {
                apply(fn, thisArg, args) {
                  const receiver =
                    thisArg != null &&
                    (typeof thisArg === 'object' || typeof thisArg === 'function')
                      ? styleTargets.get(thisArg) ?? thisArg
                      : thisArg;

                  return Reflect.apply(fn, receiver, args);
                }
              });
              methods.set(property, method);
              return method;
            },

            set(target, property, value) {
              const result = Reflect.set(target, property, value, target);
              if (
                result &&
                (property === 'fontFamily' || property === 'font' || property === 'cssText')
              ) {
                const current = target.fontFamily;
                if (current) {
                  const filtered = filterFontFamilies(current);
                  if (filtered !== current) {
                    target.setProperty('font-family', filtered);
                  }
                }
              }
              return result;
            }
          });

          styleCache.set(style, proxy);
          styleTargets.set(proxy, style);
          return proxy;
        };

        const filterStyleDeclaration = (style: CSSStyleDeclaration) => {
          const current = style.getPropertyValue('font-family');
          if (!current) return;

          const filtered = filterFontFamilies(current);
          if (filtered !== current) {
            style.setProperty(
              'font-family',
              filtered,
              style.getPropertyPriority('font-family')
            );
          }
        };

        const wrapStyleDescriptor = (proto: object) => {
          const descriptor = Object.getOwnPropertyDescriptor(proto, 'style');
          if (!descriptor?.get || !descriptor.configurable) return;

          const wrappedDescriptor: PropertyDescriptor = {
            ...descriptor,
            get: newProxy(descriptor.get, {
              apply(target, thisArg, args) {
                const style = Reflect.apply(target, thisArg, args) as CSSStyleDeclaration;
                return style ? wrapStyle(style) : style;
              }
            }),
          };

          // Keep the native setter, but filter immediately after replacing the declaration.
          if (descriptor.set) {
            wrappedDescriptor.set = newProxy(descriptor.set, {
              apply(target, thisArg, args) {
                const result = Reflect.apply(target, thisArg, args);
                const style = Reflect.apply(descriptor.get!, thisArg, []) as CSSStyleDeclaration;
                if (style) filterStyleDeclaration(wrapStyle(style));
                return result;
              }
            });
          }

          Object.defineProperty(proto, 'style', wrappedDescriptor);
        };

        const stylePrototypes = [
          win.HTMLElement?.prototype,
          win.SVGElement?.prototype,
          (win as any).MathMLElement?.prototype,
        ].filter((proto): proto is object => !!proto);

        for (const proto of stylePrototypes) {
          wrapStyleDescriptor(proto);
        }

        /*
         * CSS rule declarations use their own style getters. Do not wrap
         * CSSFontFaceRule: its font-family names a web-font face, not a
         * requested system font.
         */
        const ruleStylePrototypes = [
          (win as any).CSSStyleRule?.prototype,
          (win as any).CSSKeyframeRule?.prototype,
          (win as any).CSSPageRule?.prototype,
          (win as any).CSSMarginRule?.prototype,
        ].filter((proto): proto is object => !!proto);

        for (const proto of ruleStylePrototypes) {
          wrapStyleDescriptor(proto);
        }

        function filterStyleElement(element: HTMLStyleElement): void {
          try {
            const sheet = element.sheet;
            if (sheet) filterStyleSheet(sheet);
          } catch { }
        }

        const findStyleElement = (node: Node | null): HTMLStyleElement | null => {
          let current = node;
          while (current) {
            if (
              current.nodeType === 1 &&
              (current as Element).localName === 'style'
            ) {
              return current as HTMLStyleElement;
            }
            current = current.parentNode;
          }
          return null;
        };

        const filterStyleOwner = (node: Node | null) => {
          const owner = findStyleElement(node);
          if (owner) filterStyleElement(owner);
        };

        let scanShadowRoots: ((node: Node) => void) | undefined;

        const filterStyleTree = (node: Node | null) => {
          if (!node) return;

          if (node.nodeType === 1) {
            const element = node as Element;
            if (element.localName === 'style') {
              filterStyleElement(element as HTMLStyleElement);
            }
            for (const style of Array.from(element.querySelectorAll('style'))) {
              filterStyleElement(style as HTMLStyleElement);
            }
          } else if (node.nodeType === 9 || node.nodeType === 11) {
            const root = node as Document | DocumentFragment;
            for (const style of Array.from(root.querySelectorAll('style'))) {
              filterStyleElement(style as HTMLStyleElement);
            }
          } else {
            filterStyleOwner(node);
          }

          // querySelectorAll() does not cross Shadow DOM boundaries.
          scanShadowRoots?.(node);
        };

        const collectStyleElements = (node: any): HTMLStyleElement[] => {
          if (!node || typeof node !== 'object') return [];

          const styles: HTMLStyleElement[] = [];
          if (node.nodeType === 1 && node.localName === 'style') {
            styles.push(node as HTMLStyleElement);
          }
          if (typeof node.querySelectorAll === 'function') {
            styles.push(...Array.from(node.querySelectorAll('style')) as HTMLStyleElement[]);
          }
          return styles;
        };

        const collectStyleLinks = (node: any): HTMLLinkElement[] => {
          if (!node || typeof node !== 'object') return [];

          const links: HTMLLinkElement[] = [];
          if (node.nodeType === 1 && node.localName === 'link') {
            links.push(node as HTMLLinkElement);
          }
          if (typeof node.querySelectorAll === 'function') {
            links.push(...Array.from(node.querySelectorAll('link')) as HTMLLinkElement[]);
          }
          return links;
        };

        function filterRule(rule: CSSRule): void {
          const FontFaceRule = (win as any).CSSFontFaceRule;
          if (FontFaceRule && rule instanceof FontFaceRule) return;

          const style = (rule as any).style as CSSStyleDeclaration | undefined;
          if (style && typeof style.getPropertyValue === 'function') {
            filterStyleDeclaration(wrapStyle(style));
          }

          const nestedRules = (rule as any).cssRules as CSSRuleList | undefined;
          if (nestedRules) {
            for (let i = 0; i < nestedRules.length; i++) {
              filterRule(nestedRules[i]);
            }
          }

          const importedSheet = (rule as any).styleSheet as CSSStyleSheet | null;
          if (importedSheet) filterStyleSheet(importedSheet);
        }

        function filterStyleSheet(sheet: CSSStyleSheet): void {
          try {
            const rules = sheet.cssRules;
            for (let i = 0; i < rules.length; i++) {
              filterRule(rules[i]);
            }
          } catch {
            // Cross-origin stylesheets can expose a sheet but deny cssRules access.
          }
        }

        // Some linked stylesheets can become available before discovery/load callbacks
        // run. Filter again when page code obtains the stylesheet through these getters.
        const linkPrototype = (win as any).HTMLLinkElement?.prototype;
        if (linkPrototype) {
          useGetterProxy(linkPrototype, 'sheet', (_, getter) => ({
            apply(target, thisArg: HTMLLinkElement, args: any[]) {
              const sheet = getter.call(thisArg) as CSSStyleSheet | null;
              if (sheet) filterStyleSheet(sheet);
              return sheet;
            }
          }));
        }

        const documentPrototype = win.Document?.prototype;
        if (documentPrototype) {
          useGetterProxy(documentPrototype, 'styleSheets', (_, getter) => ({
            apply(target, thisArg: Document, args: any[]) {
              const sheets = getter.call(thisArg) as StyleSheetList;
              for (let i = 0; i < sheets.length; i++) {
                filterStyleSheet(sheets[i] as CSSStyleSheet);
              }
              return sheets;
            }
          }));
        }

        /*
         * Linked stylesheets are not reached through HTMLStyleElement.sheet.
         * Process them when discovered and again after their load event.
         */
        const observedLinks = new WeakSet<HTMLLinkElement>();

        const filterLinkStyleSheet = (link: HTMLLinkElement) => {
          if (!link.relList.contains('stylesheet')) return;

          try {
            const sheet = link.sheet;
            if (sheet) filterStyleSheet(sheet);
          } catch {
            // The browser may deny CSSOM access to a cross-origin stylesheet.
          }
        };

        const observeStyleLink = (link: HTMLLinkElement) => {
          if (!observedLinks.has(link)) {
            observedLinks.add(link);
            link.addEventListener('load', () => filterLinkStyleSheet(link));
          }

          // Handles already-loaded sheets and rel/href changes.
          filterLinkStyleSheet(link);
        };

        const processStyleSources = (node: Node) => {
          if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) {
            return;
          }

          const root = node as ParentNode;
          if (node.nodeType === 1) {
            const element = node as Element;

            if (element.localName === 'style') {
              filterStyleElement(element as HTMLStyleElement);
            } else if (element.localName === 'link') {
              observeStyleLink(element as HTMLLinkElement);
            }
          }

          for (const element of Array.from(
            root.querySelectorAll('style, link[rel~="stylesheet"]')
          )) {
            if (element.localName === 'style') {
              filterStyleElement(element as HTMLStyleElement);
            } else if (element.localName === 'link') {
              observeStyleLink(element as HTMLLinkElement);
            }
          }
        };

        const styleMutationObserverOptions: MutationObserverInit = {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['href', 'rel'],
        };

        const handleStyleMutations = (mutations: MutationRecord[]) => {
          for (const mutation of mutations) {
            if (mutation.type === 'childList') {
              for (const node of Array.from(mutation.addedNodes)) {
                processStyleSources(node);
                scanShadowRoots?.(node);
              }
            } else if (
              mutation.type === 'attributes' &&
              mutation.target.nodeType === 1 &&
              (mutation.target as Element).localName === 'link'
            ) {
              observeStyleLink(mutation.target as HTMLLinkElement);
            }
          }
        };

        const observedShadowRoots = new WeakSet<ShadowRoot>();

        const observeShadowRoot = (root: ShadowRoot) => {
          if (observedShadowRoots.has(root)) return;
          observedShadowRoots.add(root);

          processStyleSources(root);

          const observer = new win.MutationObserver(handleStyleMutations);
          observer.observe(root, styleMutationObserverOptions);

          scanShadowRoots?.(root);
        };

        scanShadowRoots = (node: Node) => {
          const elements: Element[] = [];

          if (node.nodeType === 1) {
            elements.push(node as Element);
          }

          if ('querySelectorAll' in node && typeof (node as ParentNode).querySelectorAll === 'function') {
            elements.push(...Array.from((node as ParentNode).querySelectorAll('*')));
          }

          for (const element of elements) {
            const root = element.shadowRoot;
            if (root) observeShadowRoot(root);
          }
        };

        // Scan existing document stylesheets and any open ShadowRoots already present.
        processStyleSources(win.document);
        for (const sheet of Array.from(win.document.styleSheets)) {
          filterStyleSheet(sheet);
        }
        scanShadowRoots(win.document);

        // Observe dynamically inserted document styles and links.
        const styleSourceObserver = new win.MutationObserver(handleStyleMutations);
        styleSourceObserver.observe(win.document, styleMutationObserverOptions);

        // A MutationObserver runs asynchronously and can discover a link only after
        // insertion. Capture resource load events as a fallback for links whose load
        // completes before the observer has attached a per-link listener.
        win.document.addEventListener('load', (event: Event) => {
          const target = event.target;
          if (target && (target as Element).localName === 'link') {
            filterLinkStyleSheet(target as HTMLLinkElement);
          }
        }, true);

        function filterElementStyle(element: Element): void {
          const style = (element as any).style as CSSStyleDeclaration | undefined;
          if (style) filterStyleDeclaration(style);
        }

        // CSSStyleSheet and CSSGroupingRule parse declarations without calling setProperty().
        const insertRuleHandler = {
          apply(target: Function, thisArg: any, args: any[]) {
            const index = Reflect.apply(target, thisArg, args) as number;
            try {
              const rule = thisArg.cssRules?.[index] as CSSRule | undefined;
              if (rule) filterRule(rule);
            } catch { }
            return index;
          }
        };

        const styleSheetPrototype = (win as any).CSSStyleSheet?.prototype;
        if (styleSheetPrototype) {
          useProxy(styleSheetPrototype, 'insertRule', insertRuleHandler);
          useProxy(styleSheetPrototype, 'replaceSync', {
            apply(target: Function, thisArg: CSSStyleSheet, args: any[]) {
              const result = Reflect.apply(target, thisArg, args);
              filterStyleSheet(thisArg);
              return result;
            }
          });
          useProxy(styleSheetPrototype, 'replace', {
            apply(target: Function, thisArg: CSSStyleSheet, args: any[]) {
              const promise = Reflect.apply(target, thisArg, args) as Promise<CSSStyleSheet>;
              return promise.then((sheet) => {
                filterStyleSheet(sheet);
                return sheet;
              });
            }
          });
        }

        const groupingRulePrototype = (win as any).CSSGroupingRule?.prototype;
        if (groupingRulePrototype) {
          useProxy(groupingRulePrototype, 'insertRule', insertRuleHandler);
        }

        // CSS text in a connected <style> element is parsed into a stylesheet immediately.
        useSetterProxy(win.Node.prototype, ['textContent', 'nodeValue'], {
          apply(target, thisArg, args) {
            const result = Reflect.apply(target, thisArg, args);
            filterStyleOwner(thisArg as Node);
            return result;
          }
        });

        useSetterProxy(win.Element.prototype, 'innerHTML', {
          apply(target, thisArg, args) {
            const result = Reflect.apply(target, thisArg, args);
            filterStyleTree(thisArg as Node);
            return result;
          }
        });

        // ShadowRoot has its own innerHTML setter; Element.prototype does not cover it.
        const shadowRootPrototype = (win as any).ShadowRoot?.prototype;
        if (shadowRootPrototype) {
          useSetterProxy(shadowRootPrototype, 'innerHTML', {
            apply(target, thisArg: ShadowRoot, args) {
              const result = Reflect.apply(target, thisArg, args);
              filterStyleTree(thisArg);
              return result;
            }
          });
        }

        // setHTMLUnsafe() can create Declarative Shadow Roots while parsing a fragment.
        // Scan the host subtree afterwards and install observers on each discovered open root.
        const setHTMLUnsafeHandler = {
          apply(target: Function, thisArg: Element | ShadowRoot, args: any[]) {
            const result = Reflect.apply(target, thisArg, args);
            processStyleSources(thisArg as Node);
            scanShadowRoots?.(thisArg as Node);
            return result;
          }
        };

        useProxy(win.Element.prototype as any, 'setHTMLUnsafe' as any, setHTMLUnsafeHandler);
        if (shadowRootPrototype) {
          useProxy(shadowRootPrototype, 'setHTMLUnsafe' as any, setHTMLUnsafeHandler);
        }

        const characterDataPrototype = (win as any).CharacterData?.prototype;
        if (characterDataPrototype) {
          useSetterProxy(characterDataPrototype, 'data', {
            apply(target, thisArg, args) {
              const result = Reflect.apply(target, thisArg, args);
              filterStyleOwner(thisArg as Node);
              return result;
            }
          });
          useProxy(characterDataPrototype, [
            'appendData', 'deleteData', 'insertData', 'replaceData',
          ], {
            apply(target, thisArg, args) {
              const result = Reflect.apply(target, thisArg, args);
              filterStyleOwner(thisArg as Node);
              return result;
            }
          });
        }

        // Capture style elements before insertion because DocumentFragments are emptied by insertion.
        const nodeInsertionHandler = {
          apply(target: Function, thisArg: Node, args: any[]) {
            const styles = collectStyleElements(args[0]);
            const links = collectStyleLinks(args[0]);
            // Attach before native insertion starts the stylesheet fetch.
            for (const link of links) observeStyleLink(link);
            const result = Reflect.apply(target, thisArg, args);
            filterStyleOwner(thisArg);
            for (const style of styles) filterStyleElement(style);
            for (const link of links) filterLinkStyleSheet(link);
            return result;
          }
        };

        useProxy(win.Node.prototype, [
          'appendChild', 'insertBefore', 'replaceChild',
        ], nodeInsertionHandler);

        const parentNodeHandler = {
          apply(target: Function, thisArg: Node, args: any[]) {
            const styles = args.flatMap((value) => collectStyleElements(value));
            const links = args.flatMap((value) => collectStyleLinks(value));
            // Register link listeners before append()/prepend()/replaceChildren() starts fetching.
            for (const link of links) observeStyleLink(link);
            const result = Reflect.apply(target, thisArg, args);
            filterStyleOwner(thisArg);
            for (const style of styles) filterStyleElement(style);
            for (const link of links) filterLinkStyleSheet(link);
            return result;
          }
        };

        const parentNodePrototypes = [
          win.Element?.prototype,
          win.Document?.prototype,
          win.DocumentFragment?.prototype,
        ].filter((proto) => proto != null);

        for (const proto of parentNodePrototypes) {
          useProxy(proto, ['append', 'prepend', 'replaceChildren'], parentNodeHandler);
        }

        // ShadowRoot exposes ParentNode methods on its own prototype in Chromium.
        // Hook it explicitly rather than relying on DocumentFragment inheritance.
        const shadowRootParentPrototype = (win as any).ShadowRoot?.prototype;
        if (shadowRootParentPrototype) {
          useProxy(shadowRootParentPrototype, [
            'append', 'prepend', 'replaceChildren',
          ], parentNodeHandler);
        }

        const adjacentContentHandler = {
          apply(target: Function, thisArg: Element, args: any[]) {
            const result = Reflect.apply(target, thisArg, args);
            filterStyleOwner(thisArg);

            if (typeof args[0] === 'string') {
              const position = args[0].toLowerCase();
              const root = position === 'beforebegin' || position === 'afterend'
                ? thisArg.parentNode
                : thisArg;
              filterStyleTree(root);
            }

            return result;
          }
        };

        useProxy(win.Element.prototype, [
          'insertAdjacentHTML', 'insertAdjacentText',
        ], adjacentContentHandler);

        if (typeof (win.Range.prototype as any).insertNode === 'function') {
          useProxy(win.Range.prototype, 'insertNode', {
            apply(target: Function, thisArg: Range, args: any[]) {
              const styles = collectStyleElements(args[0]);
              const result = Reflect.apply(target, thisArg, args);
              filterStyleOwner(thisArg.commonAncestorContainer);
              for (const style of styles) filterStyleElement(style);
              return result;
            }
          });
        }

        // setAttribute() writes the style attribute directly, bypassing style setters.
        useProxy(win.Element.prototype, 'setAttribute', {
          apply(target, thisArg: Element, args) {
            const result = Reflect.apply(target, thisArg, args);
            if (typeof args[0] === 'string' && args[0].toLowerCase() === 'style') {
              filterElementStyle(thisArg);
            }
            return result;
          }
        });

        useProxy(win.Element.prototype, 'setAttributeNS', {
          apply(target, thisArg: Element, args) {
            const result = Reflect.apply(target, thisArg, args);
            if (
              args[0] == null &&
              typeof args[1] === 'string' &&
              args[1].toLowerCase() === 'style'
            ) {
              filterElementStyle(thisArg);
            }
            return result;
          }
        });
      }

      /* FontFaceSet */
      if (win) {
        const emptyWoff2Base64 = "d09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA";
        const emptyWoff2 = base64ToUint8Array(emptyWoff2Base64)
        for (const v of blocklist) {
          win.document.fonts.add(new FontFace(v, emptyWoff2))
        }

        const ffs = new Set<FontFace>()
        useProxy(win.FontFaceSet.prototype, 'clear', {
          apply() {
            for (const f of ffs.values()) {
              win.document.fonts.delete(f)
            }
            return ffs.clear()
          }
        })
        useProxy(win.FontFaceSet.prototype, [
          'add', 'delete', 'has',
        ], (key) => ({
          apply(target, thisArg, args) {
            const res = Reflect.apply(target, thisArg, args)
            Reflect.apply(ffs[key], ffs, args)
            return res
          },
        }))
        useProxy(win.FontFaceSet.prototype, [
          Symbol.iterator, 'forEach', 'entries', 'keys', 'values',
        ], (key) => ({
          apply(target, thisArg, args) {
            return Reflect.apply(ffs[key], ffs, args)
          },
        }))
        useGetterProxy(win.FontFaceSet.prototype, 'size', (key) => ({
          apply() { return Reflect.get(ffs, key) }
        }))
      }

      /* FontFace */
      if (win) {
        useProxy(win, 'FontFace', {
          construct: (target, args: ConstructorParameters<typeof FontFace>, newTarget) => {
            const source = args[1]
            if (typeof source === 'string' && source.startsWith('local(')) {
              notify('strong.fonts')
              const name = source.substring(source.indexOf('(') + 1, source.indexOf(')'));
              if (name && !allowSet.has(name.replace(quotesReg, "").toLowerCase())) {
                args[1] = `local("")`
              }
            }
            return Reflect.construct(target, args, newTarget)
          },
        })
      }

      /* Canvas 2d */
      if (worker || win) {
        const fontSymbol = Symbol('font');

        function parseFontString(fontStr: string) {
          const match = fontStr.match(/^(.*?\d+px(?:\/\d+)?\s+)(.+)$/);
          if (!match) {
            return { prefix: "", families: [] };
          }

          const prefix = match[1].trim();
          const familyPart = match[2];

          const families = familyPart
            .split(",")
            .map(f => f.trim().replace(quotesReg, ""));

          return { prefix, families };
        }

        [
          worker?.OffscreenCanvasRenderingContext2D,
          win?.CanvasRenderingContext2D,
        ].forEach((intf) => {
          if (!intf) return;

          useSetterProxy(intf.prototype, 'font', (key, setter) => ({
            apply(target, thisArg: CanvasRenderingContext2D, args) {
              notify('strong.fonts')
              const font = args[0]
              if (font) {
                const { prefix, families } = parseFontString(font);
                const fs = families.filter(f => allowSet.has(f.toLowerCase()));
                if (fs.length === 0) {
                  fs.push('sans-serif')
                }
                args[0] = `${prefix} ${fs.map(f => `"${f}"`).join(',')}`;
                (thisArg as any)[fontSymbol] = font;
              }
              return setter.call(thisArg, args[0])
            }
          }))

          useGetterProxy(intf.prototype, 'font', (key, getter) => ({
            apply(target, thisArg: CanvasRenderingContext2D, args) {
              notify('strong.fonts')
              const font = (thisArg as any)[fontSymbol]
              if (font) {
                return font
              }
              return getter.call(thisArg)
            }
          }))
        })
      }
    }
  },

  /**
   * Webgpu
   */
  {
    condition: ({ conf }) => conf.fp.other.webgpu.type !== HookType.default,
    onEnable: ({ win, conf, useSeed, useDefine, useProxy, newProxy }) => {
      if (!win) return;

      const seed = useSeed(conf.fp.other.webgpu)
      if (seed == null) return;

      /* GPUAdapter & GPUDevice */
      {
        const makeNoise = (raw: any, offset: number) => {
          notify('strong.webgpu')
          const rn = seededRandom(seed + (offset * 7), 64, 1)
          return raw ? raw - Math.floor(rn) : raw;
        }

        const handler = (_: any, desc: PropertyDescriptor) => {
          const getter = desc.get
          return getter && {
            get() {
              const limits = getter.call(this);
              return newProxy(limits, {
                get(target, prop) {
                  const value = target[prop];
                  switch (prop) {
                    case "maxBufferSize": return makeNoise(value, 0);
                    case "maxStorageBufferBindingSize": return makeNoise(value, 1);
                  }
                  return typeof value === "function" ? value.bind(target) : value;
                }
              })
            }
          }
        }

        // @ts-ignore
        win.GPUAdapter && useDefine(win.GPUAdapter.prototype, 'limits', handler)
        // @ts-ignore
        win.GPUDevice && useDefine(win.GPUDevice.prototype, 'limits', handler)
      }

      /*** GPUCommandEncoder ***/
      // @ts-ignore
      if (win.GPUCommandEncoder?.prototype?.beginRenderPass) {
        // @ts-ignore
        useProxy(win.GPUCommandEncoder.prototype, 'beginRenderPass', {
          apply(target, self, args) {
            notify('strong.webgpu')
            if (args?.[0]?.colorAttachments?.[0]?.clearValue) {
              try {
                const _clearValue = args[0].colorAttachments[0].clearValue
                let offset = 0
                for (let key in _clearValue) {
                  let value = _clearValue[key]
                  const noise = seededRandom(seed + (offset++ * 7), 0.01, 0.001)
                  value += value * noise * -1
                  _clearValue[key] = Math.abs(value)
                }
                args[0].colorAttachments[0].clearValue = _clearValue;
              } catch (e) { }
            }
            return Reflect.apply(target, self, args);
          }
        })
      }

      /*** GPUQueue ***/
      // @ts-ignore
      if (win.GPUQueue?.prototype?.writeBuffer) {
        // @ts-ignore
        useProxy(win.GPUQueue.prototype, 'writeBuffer', {
          apply(target, self, args) {
            notify('strong.webgpu')
            const _data = args?.[2]
            if (_data && _data instanceof Float32Array) {
              try {
                const count = Math.ceil(_data.length * 0.05)
                let offset = 0
                const selected = Array(_data.length)
                  .map((_, i) => i)
                  .sort(() => seededRandom(seed + (offset++ * 7), 1, -1))
                  .slice(0, count);

                offset = 0
                for (let i = 0; i < selected.length; i++) {
                  const index = selected[i];
                  let value = _data[index];
                  const noise = seededRandom(seed + (offset++ * 7), +0.0001, -0.0001)
                  _data[index] += noise * value;
                }
                // args[2] = _data;
              } catch (e) { }
            }
            return Reflect.apply(target, self, args);
          }
        })
      }
    },
  },

  /**
   * DomRect
   */
  {
    condition: ({ conf }) => conf.fp.other.domRect.type !== HookType.default,
    onEnable: ({ win, conf, useSeed, useProxy }) => {
      if (!win) return;

      const seed = useSeed(conf.fp.other.domRect)
      if (seed == null) return;

      const noise = seededRandom(seed, 1e-6, -1e-6);

      {
        const handler = {
          apply(target: () => DOMRect, thisArg: any, args: any) {
            notify('strong.domRect')
            const rect = Reflect.apply(target, thisArg, args);
            if (rect) {
              if (rect.x !== 0) rect.x += noise;
              if (rect.width !== 0) rect.width += noise;
            }
            return rect;
          }
        }
        useProxy(win.Element.prototype, 'getBoundingClientRect', handler)
        useProxy(win.Range.prototype, 'getBoundingClientRect', handler)
      }

      {
        const handler = {
          apply(target: () => DOMRectList, thisArg: any, args: any) {
            notify('strong.domRect')
            const rlist = Reflect.apply(target, thisArg, args);
            if (rlist) {
              for (let i = 0; i < rlist.length; i++) {
                const rect = rlist[i];
                if (rect.x !== 0) rect.x += noise;
                if (rect.width !== 0) rect.width += noise;
              }
            }
            return rlist;
          }
        }
        useProxy(win.Element.prototype, 'getClientRects', handler)
        useProxy(win.Range.prototype, 'getClientRects', handler)
      }
    }
  },

  /**
   * .ownProperties
   */
  {
    onEnable: ({ gthis, symbol, useProxy }) => {
      const symbolSet = new Set(Object.values(symbol))

      {
        useProxy(gthis.Object, 'getOwnPropertyNames', {
          apply(target, thisArg, args) {
            const res = Reflect.apply(target, thisArg, args) as string[];
            if (res) {
              const disown = args[0]?.[symbol.disown];
              if (disown && disown instanceof Set) {
                return res.filter((v) => !disown.has(v));
              }
            }
            return res;
          }
        });

        useProxy(gthis.Object, 'getOwnPropertyDescriptors', {
          apply(target, thisArg, args) {
            const res = Reflect.apply(target, thisArg, args);
            if (res) {
              for (let v of symbolSet) {
                delete res[v];
              }

              const disown = args[0]?.[symbol.disown];
              if (disown && disown instanceof Set) {
                for (let v of disown) {
                  delete res[v];
                }
              }
            }
            return res;
          }
        });

        useProxy(gthis.Object, 'getOwnPropertySymbols', {
          apply(target, thisArg, args) {
            const res = Reflect.apply(target, thisArg, args) as symbol[];
            return res?.filter((v) => !symbolSet.has(v));
          }
        });

        useProxy(gthis.Reflect, 'ownKeys', {
          apply(target, thisArg, args) {
            const res = Reflect.apply(target, thisArg, args) as (string | symbol)[];
            if (res) {
              const disown = args[0]?.[symbol.disown];
              if (disown && disown instanceof Set) {
                return res.filter((v) => typeof v === 'symbol' ? !symbolSet.has(v) : !disown.has(v));
              } else {
                return res.filter((v: any) => !symbolSet.has(v));
              }
            }
            return res;
          }
        });
      }

      {
        const handler = {
          apply(target: any, thisArg: any, args: any[]) {
            const obj = args[0];
            const key = args[1];
            if (key != null && typeof obj === 'object') {
              if (symbolSet.has(key)) return undefined;
              const disown = obj[symbol.disown];
              if (disown && disown instanceof Set) {
                if (disown.has(key)) return undefined;
              }
            }
            return Reflect.apply(target, thisArg, args);
          }
        }
        useProxy(gthis.Object, 'getOwnPropertyDescriptor', handler)
        useProxy(gthis.Reflect, 'getOwnPropertyDescriptor', handler)
      }
    }
  },

  /**
   * .setPrototypeOf
   */
  {
    onEnable: ({ gthis, symbol, hasRaw, useProxy }) => {
      useProxy(gthis.Reflect, 'setPrototypeOf', {
        apply(target: any, self: any, args: any[]) {
          const src = args[0]
          const dst = args[1]
          if (hasRaw(src) && dst != null) {
            dst[symbol.reflect] = true
            const res = Reflect.apply(target, self, args);
            delete dst[symbol.reflect]
            return res;
          }
          return Reflect.apply(target, self, args);
        }
      })
    }
  },

  /**
   * .toString
   */
  {
    onEnable: ({ gthis, info, symbol, myProxy, otherProxy, useProxy }) => {
      function isRealFunction(obj: any) {
        const target = Function.prototype.toString
        let proto = obj;
        while (proto = Object.getPrototypeOf(proto)) {
          if (proto.toString === target) {
            return !otherProxy.has(proto)
          }
        }
        return false;
      }

      useProxy(gthis.Function.prototype, 'toString', {
        apply(target: any, self: any, args: any[]) {
          try {
            if (self != null && myProxy.has(self)) {
              const raw = self[symbol.raw]
              if (raw) return Reflect.apply(target, raw, args);
            }
            return Reflect.apply(target, self, args);
          } catch (e: any) {
            // 堆栈伪造
            if (info.browser !== 'firefox') {
              const es = e.stack.split('\n')
              if (isRealFunction(self)) {
                es[1] = es[1].replace('Object', 'Function')
              }
              es.splice(2, 1);
              e.stack = es.join('\n');
            }
            throw e;
          }
        }
      })

    }
  },

  /**
   * Proxy
   */
  {
    onEnable: ({ gthis, otherProxy, useProxy }) => {
      useProxy(gthis, 'Proxy', {
        construct(target, args, newTarget) {
          const v = Reflect.construct(target, args, newTarget)
          otherProxy.add(v)
          return v;
        }
      })
    }
  },

];
