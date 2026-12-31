import type { AiTask } from '../../shared/contracts/domains/ai'

export type AiModelAdapter =
  | {
      kind: 'segment'
      inputSize: number
      mean: [number, number, number]
      std: [number, number, number]
    }
  | { kind: 'inpaint'; engine: 'migan' | 'lama' }
  | { kind: 'upscale'; tileSize: number; overlap: number }

export interface AiModelDefinition {
  id: string
  task: AiTask
  name: string
  description: string
  version: string
  sizeBytes: number
  license: string
  url: string
  sha256: string
  fileName: string
  recommended: boolean
  adapter: AiModelAdapter
}

/** 宿主官方模型目录：模型文件不随安装包分发，按需下载并校验 SHA-256 */
export const DEFAULT_AI_MODELS: AiModelDefinition[] = [
  {
    id: 'segment-isnet',
    task: 'segment',
    name: 'IS-Net 高质量',
    description: '高质量主体分割，边缘更细，适合复杂主体与发丝（约 170 MB）。',
    version: '1.0',
    sizeBytes: 178648008,
    license: 'Apache-2.0',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx',
    sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a',
    fileName: 'isnet-general-use.onnx',
    recommended: true,
    adapter: {
      kind: 'segment',
      inputSize: 1024,
      mean: [0.5, 0.5, 0.5],
      std: [1, 1, 1]
    }
  },
  {
    id: 'segment-u2netp',
    task: 'segment',
    name: 'U²-NetP 快速',
    description: '轻量快速（约 4.6 MB），适合简单主体与快速预览。',
    version: '1.0',
    sizeBytes: 4574861,
    license: 'Apache-2.0',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
    sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    fileName: 'u2netp.onnx',
    recommended: false,
    adapter: {
      kind: 'segment',
      inputSize: 320,
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225]
    }
  },
  {
    id: 'inpaint-migan',
    task: 'inpaint',
    name: 'MI-GAN 图像消除',
    description: '离线修复小中型物体与路人，适合背景补全和瑕疵消除（约 27 MB）。',
    version: '2',
    sizeBytes: 28079181,
    license: 'MIT',
    url: 'https://huggingface.co/andraniksargsyan/migan/resolve/406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx',
    sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b',
    fileName: 'migan_pipeline_v2.onnx',
    recommended: true,
    adapter: { kind: 'inpaint', engine: 'migan' }
  },
  {
    id: 'inpaint-lama',
    task: 'inpaint',
    name: 'LaMa 高质量消除',
    description: '大面积物体与复杂背景修复更自然（约 208 MB）。',
    version: '1.0',
    sizeBytes: 208044816,
    license: 'Apache-2.0',
    url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx',
    sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6',
    fileName: 'lama_fp32.onnx',
    recommended: false,
    adapter: { kind: 'inpaint', engine: 'lama' }
  },
  {
    id: 'upscale-realesrgan-x4plus',
    task: 'upscale',
    name: 'Real-ESRGAN x4plus 通用',
    description: '4× 放大，细节增强并抑制噪点，适合真实质感画面（约 64 MB）。',
    version: '1.0',
    sizeBytes: 67160311,
    license: 'BSD-3-Clause',
    url: 'https://huggingface.co/bukuroo/RealESRGAN-ONNX/resolve/e45e9be5844c286aefee70aeabf99917cef1c9f2/realesrgan_x4plus-128.onnx',
    sha256: '6a6f4a3d58553d40fdd443d9e5f4b2deb9b52bef1ec2947700fc2167ac876c7d',
    fileName: 'realesrgan_x4plus_128.onnx',
    recommended: true,
    adapter: { kind: 'upscale', tileSize: 128, overlap: 16 }
  },
  {
    id: 'upscale-realesrgan-anime',
    task: 'upscale',
    name: 'Real-ESRGAN Anime 6B',
    description: '4× 放大，线条更干净，适合二次元与游戏风格画面（约 18 MB）。',
    version: '1.0',
    sizeBytes: 18352469,
    license: 'BSD-3-Clause',
    url: 'https://huggingface.co/RekluzLabs/realesrgan_anime6b.onnx/resolve/d5377ec6204295bca15f0a7967579dc5e25e2ae6/realesrgan_anime6b.onnx',
    sha256: '45bd54934aeabe8df744c8fdacb9e8846c9b55cb4e60c499db77405d1625a667',
    fileName: 'realesrgan_anime6b.onnx',
    recommended: false,
    adapter: { kind: 'upscale', tileSize: 128, overlap: 16 }
  }
]

export function findAiModel(id: string, catalog = DEFAULT_AI_MODELS): AiModelDefinition | null {
  return catalog.find((model) => model.id === id) ?? null
}
