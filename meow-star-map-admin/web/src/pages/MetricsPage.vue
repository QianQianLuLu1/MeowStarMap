<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { api, ApiError, type MetricsOverviewResponse } from '../api/client'

/**
 * 首页（数据看板）。
 *
 * 展示层全部用 Element Plus：el-card / el-statistic / el-row / el-col / el-divider / el-button，
 * 配色一律走 `--el-*` 主题变量，不写死颜色；趋势图 Element 没有图表组件，这里用手写 SVG，
 * 但同样只引用主题变量，跟随后台主题变化。
 *
 * 数据侧：接口是参数化的（`?days=` / `?from&to`），这里目前只取近七日；
 * 加别的维度只改 WINDOW_DAYS 或传入区间。
 */

const WINDOW_DAYS = 7
const POLL_MS = 10_000

// ===== 图表几何（viewBox 坐标，随容器等比缩放） =====
const VIEW_WIDTH = 900
const VIEW_HEIGHT = 200
const PAD_LEFT = 40
const PAD_RIGHT = 12
const PAD_TOP = 14
const PAD_BOTTOM = 26
const INNER_WIDTH = VIEW_WIDTH - PAD_LEFT - PAD_RIGHT
const INNER_HEIGHT = VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM
const BASELINE = PAD_TOP + INNER_HEIGHT
const TICK_COUNT = 4
const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10]

const loading = ref(true)
const data = ref<MetricsOverviewResponse | null>(null)
const updatedAt = ref<Date | null>(null)
const hoverIndex = ref<number | null>(null)
let requestSeq = 0
let timer: number | undefined

const series = computed(() => data.value?.series ?? [])
const today = computed(() => data.value?.today)
const stats = computed(() => data.value?.window)
const rangeText = computed(() => {
  const range = data.value?.range
  return range ? `${range.from} ~ ${range.to}（${range.days} 天）` : '—'
})

async function load(silent = false): Promise<void> {
  const seq = ++requestSeq
  if (!silent) loading.value = true
  try {
    const res = await api.get<MetricsOverviewResponse>(
      `/api/admin/metrics/overview?days=${WINDOW_DAYS}`
    )
    if (seq !== requestSeq) return
    data.value = res
    updatedAt.value = new Date(res.asOf)
  } catch (err) {
    if (seq === requestSeq && !silent) {
      ElMessage.error(err instanceof ApiError ? err.message : '加载看板数据失败')
    }
  } finally {
    if (seq === requestSeq && !silent) loading.value = false
  }
}

function startPolling(): void {
  stopPolling()
  timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void load(true)
  }, POLL_MS)
}

function stopPolling(): void {
  if (timer !== undefined) {
    window.clearInterval(timer)
    timer = undefined
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') void load(true)
}

onMounted(() => {
  void load()
  startPolling()
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  stopPolling()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

// ===== 比率（转成 0-100 交给 el-statistic 的 suffix/precision 展示） =====
function toPercent(rate: number | undefined): number {
  if (!rate || !Number.isFinite(rate)) return 0
  return Math.round(rate * 1000) / 10
}

const updatedText = computed(() =>
  updatedAt.value ? updatedAt.value.toLocaleTimeString('zh-CN', { hour12: false }) : '—'
)

// ===== 折线 =====
function niceMax(peak: number): number {
  const floor = TICK_COUNT
  if (!Number.isFinite(peak) || peak <= floor) return floor
  const rawStep = peak / TICK_COUNT
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  const normalized = rawStep / magnitude
  const factor = NICE_STEPS.find((step) => step >= normalized) ?? 10
  return factor * magnitude * TICK_COUNT
}

const dauMax = computed(() =>
  niceMax(series.value.reduce((max, point) => Math.max(max, point.dau), 0))
)

const ticks = computed(() =>
  Array.from({ length: TICK_COUNT + 1 }, (_, index) => {
    const value = (dauMax.value / TICK_COUNT) * index
    return { value, y: PAD_TOP + INNER_HEIGHT - (value / dauMax.value) * INNER_HEIGHT }
  })
)

interface ChartPoint {
  day: string
  dau: number
  index: number
  x: number
  y: number
}

const points = computed<ChartPoint[]>(() => {
  const list = series.value
  const count = list.length
  if (count === 0) return []
  const stepX = count > 1 ? INNER_WIDTH / (count - 1) : 0
  return list.map((point, index) => ({
    day: point.day,
    dau: point.dau,
    index,
    x: count > 1 ? PAD_LEFT + stepX * index : PAD_LEFT + INNER_WIDTH / 2,
    y: PAD_TOP + INNER_HEIGHT - (point.dau / dauMax.value) * INNER_HEIGHT
  }))
})

const linePath = computed(() =>
  points.value
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ')
)

const hoverPoint = computed(() => {
  const index = hoverIndex.value
  if (index === null) return null
  return points.value[index] ?? null
})

function onChartMove(event: MouseEvent): void {
  const svg = event.currentTarget as SVGSVGElement | null
  const list = points.value
  if (!svg || list.length === 0) return
  const rect = svg.getBoundingClientRect()
  if (rect.width <= 0) return
  const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (const point of list) {
    const distance = Math.abs(point.x - x)
    if (distance < bestDistance) {
      bestDistance = distance
      best = point.index
    }
  }
  hoverIndex.value = best
}

const allZero = computed(() => series.value.length > 0 && series.value.every((p) => p.dau === 0))
</script>

<template>
  <el-card
    v-loading="loading"
    shadow="never"
    class="page-card"
  >
    <template #header>
      <div class="page-header">
        <div class="page-heading">
          <span class="page-title">数据看板</span>
          <el-divider direction="vertical" />
          <el-text
            size="small"
            type="info"
          >
            近七日 {{ rangeText }}
          </el-text>
        </div>
        <div class="page-actions">
          <el-text
            size="small"
            type="info"
          >
            更新于 {{ updatedText }} · 每 10 秒自动刷新
          </el-text>
          <el-button
            :icon="Refresh"
            :loading="loading"
            @click="load()"
          >
            刷新
          </el-button>
        </div>
      </div>
    </template>

    <!-- 今日 DAU + 近七日趋势 -->
    <el-row
      :gutter="24"
      align="middle"
    >
      <el-col
        :span="4"
        :xs="24"
        :sm="8"
      >
        <el-statistic
          title="今日 DAU"
          :value="today?.dau ?? 0"
          :value-style="{ fontSize: '40px' }"
        />
        <el-text
          size="small"
          type="info"
        >
          今日安装 {{ today?.installs ?? 0 }} · 卸载 {{ today?.uninstalls ?? 0 }}
        </el-text>
      </el-col>
      <el-col
        :span="20"
        :xs="24"
        :sm="16"
      >
        <svg
          :viewBox="`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`"
          class="chart"
          role="img"
          aria-label="近七日 DAU 趋势"
          @mousemove="onChartMove"
          @mouseleave="hoverIndex = null"
        >
          <line
            v-for="tick in ticks"
            :key="`grid-${tick.value}`"
            class="grid-line"
            :x1="PAD_LEFT"
            :y1="tick.y"
            :x2="PAD_LEFT + INNER_WIDTH"
            :y2="tick.y"
          />
          <text
            v-for="tick in ticks"
            :key="`tick-${tick.value}`"
            class="axis-text"
            :x="PAD_LEFT - 8"
            :y="tick.y + 4"
            text-anchor="end"
          >
            {{ Number.isInteger(tick.value) ? tick.value : tick.value.toFixed(1) }}
          </text>

          <path
            class="line"
            :d="linePath"
          />
          <circle
            v-for="point in points"
            :key="`dot-${point.day}`"
            class="dot"
            :cx="point.x"
            :cy="point.y"
            r="2.6"
          />

          <text
            v-for="point in points"
            :key="`x-${point.day}`"
            class="axis-text"
            :x="point.x"
            :y="BASELINE + 17"
            text-anchor="middle"
          >
            {{ point.day.slice(5) }}
          </text>

          <text
            v-if="allZero"
            class="empty-hint"
            :x="PAD_LEFT + INNER_WIDTH / 2"
            :y="PAD_TOP + INNER_HEIGHT / 2"
            text-anchor="middle"
          >
            近七日暂无日活上报
          </text>

          <g
            v-if="hoverPoint"
            class="hover"
          >
            <line
              class="crosshair"
              :x1="hoverPoint.x"
              :y1="PAD_TOP"
              :x2="hoverPoint.x"
              :y2="BASELINE"
            />
            <circle
              class="hover-dot"
              :cx="hoverPoint.x"
              :cy="hoverPoint.y"
              r="3.6"
            />
            <text
              class="hover-text"
              :x="hoverPoint.x"
              :y="Math.max(hoverPoint.y - 10, PAD_TOP + 10)"
              text-anchor="middle"
            >
              {{ hoverPoint.day.slice(5) }} · {{ hoverPoint.dau }}
            </text>
          </g>
        </svg>
      </el-col>
    </el-row>

    <el-divider />

    <!-- 指标卡 -->
    <el-row :gutter="12">
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="去重 DAU"
            :value="stats?.uniqueDevices ?? 0"
          />
          <el-text
            size="small"
            type="info"
          >
            区间内去重设备
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="安装数"
            :value="stats?.installs ?? 0"
          />
          <el-text
            size="small"
            type="info"
          >
            覆盖升级各计一次
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="卸载数"
            :value="stats?.uninstalls ?? 0"
          />
          <el-text
            size="small"
            type="info"
          >
            卸载成功次数
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="安装异常数"
            :value="stats?.failures ?? 0"
          />
          <el-text
            size="small"
            type="info"
          >
            安装失败次数
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="净安装数"
            :value="stats?.netInstalls ?? 0"
          />
          <el-text
            size="small"
            type="info"
          >
            安装数 − 卸载数
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="最新版更新率"
            :value="toPercent(stats?.latestVersionRate)"
            suffix="%"
            :precision="1"
          />
          <el-text
            size="small"
            type="info"
          >
            {{ stats?.latestVersion ? `${stats.latestVersion} · ${stats.latestVersionDevices}/${stats.uniqueDevices} 台` : '暂无版本数据' }}
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="卸载率"
            :value="toPercent(stats?.uninstallRate)"
            suffix="%"
            :precision="1"
          />
          <el-text
            size="small"
            type="info"
          >
            卸载数 ÷ 安装数
          </el-text>
        </div>
      </el-col>
      <el-col
        :span="3"
        :xs="12"
        :sm="8"
        :md="6"
        :lg="3"
      >
        <div class="metric">
          <el-statistic
            title="安装失败率"
            :value="toPercent(stats?.installFailureRate)"
            suffix="%"
            :precision="1"
          />
          <el-text
            size="small"
            type="info"
          >
            异常数 ÷（安装数 + 异常数）
          </el-text>
        </div>
      </el-col>
    </el-row>
  </el-card>
</template>

<style scoped>
/* 与 UsersPage / RolesPage 一致：只补布局，颜色一律用 Element 主题变量 */
.page-card {
  border-radius: 6px;
}

.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 8px;
}

.page-heading :deep(.el-divider--vertical) {
  margin: 0;
}

.page-title {
  font-size: 16px;
  font-weight: 600;
}

.page-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* Element 的 el-text 自带 align-self:center，在纵向 flex 里会把说明文字右移，这里按场景分别对齐 */
.page-heading :deep(.el-text) {
  align-self: center;
  white-space: nowrap;
}

.metric :deep(.el-text) {
  align-self: flex-start;
}

.chart {
  display: block;
  width: 100%;
  height: auto;
}

.metric {
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 100%;
  padding: 12px 14px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
}

.grid-line {
  stroke: var(--el-border-color-lighter);
  stroke-width: 1;
}

.axis-text {
  fill: var(--el-text-color-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.line {
  fill: none;
  stroke: var(--el-text-color-regular);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.dot {
  fill: var(--el-bg-color);
  stroke: var(--el-text-color-regular);
  stroke-width: 1.4;
}

.empty-hint {
  fill: var(--el-text-color-placeholder);
  font-size: 12px;
}

.hover {
  pointer-events: none;
}

.crosshair {
  stroke: var(--el-border-color);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.hover-dot {
  fill: var(--el-text-color-regular);
  stroke: var(--el-bg-color);
  stroke-width: 1.4;
}

.hover-text {
  fill: var(--el-text-color-regular);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
