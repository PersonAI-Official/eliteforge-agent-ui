import { useState, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import type { RenderContext } from "@personai/agent-ui-a2ui-core";
import type { A2UIReactNativeTheme } from "./index";

function formatStatistic(
  value: unknown,
  precision?: number,
  grouping = true,
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat("zh-CN", {
        useGrouping: grouping,
        minimumFractionDigits: precision ?? 0,
        maximumFractionDigits: precision ?? 2,
      }).format(value)
    : "—";
}

const CHART_COLORS = [
  "#5b8def",
  "#22b07d",
  "#e89b3c",
  "#a78bfa",
  "#f06292",
];

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const asText = (value: unknown): string => (value == null ? "" : String(value));

function withAlpha(color: string, alpha: number): string {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(value);
  const channels = hex
    ? (() => {
        const raw =
          hex[1].length === 3
            ? hex[1]
                .split("")
                .map((part) => `${part}${part}`)
                .join("")
            : hex[1];
        return [
          Number.parseInt(raw.slice(0, 2), 16),
          Number.parseInt(raw.slice(2, 4), 16),
          Number.parseInt(raw.slice(4, 6), 16),
        ];
      })()
    : rgb
      ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
      : null;
  if (!channels) return color;
  return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
}

function LineSegment({
  x1,
  y1,
  x2,
  y2,
  color,
  strokeWidth = 2,
}: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth?: number;
}) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 0.5) return null;
  const angle = Math.atan2(dy, dx);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  return (
    <View
      style={{
        position: "absolute",
        left: cx - length / 2,
        top: cy - strokeWidth / 2,
        width: length,
        height: strokeWidth,
        borderRadius: strokeWidth / 2,
        backgroundColor: color,
        transform: [{ rotate: `${angle}rad` }],
      }}
    />
  );
}

function ChartDataTable({
  labels,
  series,
  theme,
}: {
  labels: string[];
  series: Array<{ name?: unknown; values: unknown[] }>;
  theme: A2UIReactNativeTheme;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginTop: 8 }}
    >
      <View
        style={{
          minWidth: "100%",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.borderColor,
          borderRadius: Math.max(6, theme.borderRadius - 4),
          overflow: "hidden",
        }}
      >
        <View
          style={{
            flexDirection: "row",
            backgroundColor: withAlpha(theme.textColor, 0.06),
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.borderColor,
          }}
        >
          <Text
            style={{
              minWidth: 88,
              flex: 1.2,
              paddingHorizontal: 10,
              paddingVertical: 7,
              fontSize: 12,
              fontWeight: "600",
              color: theme.mutedTextColor,
            }}
          >
            维度
          </Text>
          {series.map((s, idx) => (
            <Text
              key={`h-${idx}`}
              numberOfLines={1}
              style={{
                minWidth: 72,
                flex: 1,
                paddingHorizontal: 10,
                paddingVertical: 7,
                fontSize: 12,
                fontWeight: "600",
                color: theme.mutedTextColor,
                textAlign: "right",
              }}
            >
              {asText(s.name)}
            </Text>
          ))}
        </View>
        {labels.map((name, rowIdx) => (
          <View
            key={`r-${rowIdx}`}
            style={{
              flexDirection: "row",
              borderBottomWidth:
                rowIdx < labels.length - 1 ? StyleSheet.hairlineWidth : 0,
              borderBottomColor: theme.borderColor,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                minWidth: 88,
                flex: 1.2,
                paddingHorizontal: 10,
                paddingVertical: 7,
                fontSize: 12,
                color: theme.textColor,
                fontVariant: ["tabular-nums"],
              }}
            >
              {name}
            </Text>
            {series.map((s, colIdx) => (
              <Text
                key={`c-${rowIdx}-${colIdx}`}
                numberOfLines={1}
                style={{
                  minWidth: 72,
                  flex: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  fontSize: 12,
                  color: theme.textColor,
                  textAlign: "right",
                  fontVariant: ["tabular-nums"],
                }}
              >
                {formatStatistic(s.values[rowIdx])}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function splitFiniteSegments<T>(
  items: T[],
  getValue: (item: T, index: number) => unknown,
): Array<Array<{ item: T; value: number; index: number }>> {
  const segments: Array<Array<{ item: T; value: number; index: number }>> = [];
  let current: Array<{ item: T; value: number; index: number }> = [];
  items.forEach((item, index) => {
    const val = getValue(item, index);
    if (isFiniteNumber(val)) {
      current.push({ item, value: val, index });
    } else if (current.length) {
      segments.push(current);
      current = [];
    }
  });
  if (current.length) segments.push(current);
  return segments;
}

function SparklineView({
  label,
  values,
  theme,
  color,
}: {
  label: string;
  values: unknown[];
  theme: A2UIReactNativeTheme;
  color: string;
}) {
  const [width, setWidth] = useState(0);
  const finiteValues = values.filter(isFiniteNumber);
  if (!finiteValues.length) {
    return (
      <View style={{ gap: 4 }}>
        {label ? (
          <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
            {label}
          </Text>
        ) : null}
        <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>暂无数据</Text>
      </View>
    );
  }
  const height = 44;
  const padX = 6;
  const padY = 6;
  const min = Math.min(...finiteValues);
  const max = Math.max(...finiteValues);
  const span = max - min || 1;
  const toX = (i: number) =>
    values.length === 1
      ? width / 2
      : padX + (i / (values.length - 1)) * (width - padX * 2);
  const toY = (v: number) => padY + (1 - (v - min) / span) * (height - padY * 2);
  const segments = width > padX * 2 ? splitFiniteSegments(values, (v) => v) : [];

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== width) setWidth(nextWidth);
  };

  return (
    <View style={{ gap: 4, width: "100%" }}>
      {label ? (
        <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>{label}</Text>
      ) : null}
      <View onLayout={handleLayout} style={{ height, width: "100%" }}>
        {segments.map((seg, segIdx) => (
          <View key={`sp-${segIdx}`} style={StyleSheet.absoluteFill} pointerEvents="none">
            {seg.slice(1).map((pt, i) => (
              <LineSegment
                key={`seg-${segIdx}-${i}`}
                x1={toX(seg[i].index)}
                y1={toY(seg[i].value)}
                x2={toX(pt.index)}
                y2={toY(pt.value)}
                color={color}
                strokeWidth={2}
              />
            ))}
            {seg.map((pt) => (
              <View
                key={`pt-${pt.index}`}
                style={{
                  position: "absolute",
                  left: toX(pt.index) - 2.5,
                  top: toY(pt.value) - 2.5,
                  width: 5,
                  height: 5,
                  borderRadius: 2.5,
                  backgroundColor: color,
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

function ChartView({
  label,
  type,
  labels,
  series,
  theme,
  expanded,
  onToggleExpanded,
}: {
  label: string;
  type: string;
  labels: string[];
  series: Array<{ name?: unknown; values: unknown[] }>;
  theme: A2UIReactNativeTheme;
  expanded?: boolean;
  onToggleExpanded?: (next: boolean) => void;
}) {
  const [width, setWidth] = useState(0);
  const [localExpanded, setLocalExpanded] = useState(false);
  const dataExpanded = expanded ?? localExpanded;
  const toggleExpanded = () => {
    const next = !dataExpanded;
    if (onToggleExpanded) onToggleExpanded(next);
    else setLocalExpanded(next);
  };

  const circular = type === "pie" || type === "donut";
  const plotted = circular ? series.slice(0, 1) : series;
  const numbers: number[] = plotted.flatMap((s) =>
    s.values.slice(0, labels.length).filter(isFiniteNumber),
  );
  if (!labels.length || !numbers.length) {
    return (
      <View style={{ gap: 6 }}>
        {label ? (
          <Text
            style={{ fontSize: 14, fontWeight: "600", color: theme.textColor }}
          >
            {label}
          </Text>
        ) : null}
        <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>暂无数据</Text>
      </View>
    );
  }

  const chartHeight = 148;
  const axisLeft = 36;
  const padRight = 10;
  const padTop = 10;
  const padBottom = 10;
  const plotWidth = Math.max(0, width - axisLeft - padRight);
  const plotHeight = chartHeight - padTop - padBottom;
  const min = Math.min(0, ...numbers);
  const max = Math.max(0, ...numbers);
  const span = max - min || 1;
  const toX = (i: number) =>
    axisLeft + ((i + 0.5) / labels.length) * plotWidth;
  const toY = (v: number) => padTop + (1 - (v - min) / span) * plotHeight;
  const zeroY = toY(0);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== width) setWidth(nextWidth);
  };

  return (
    <View style={{ gap: 8, width: "100%" }}>
      {label ? (
        <Text
          style={{ fontSize: 14, fontWeight: "600", color: theme.textColor }}
        >
          {label}
        </Text>
      ) : null}
      {circular ? (
        <View style={{ gap: 8 }}>
          {(() => {
            const values = labels.map((_, i) =>
              isFiniteNumber(plotted[0].values[i])
                ? Math.max(0, plotted[0].values[i] as number)
                : 0,
            );
            const total = values.reduce((sum, v) => sum + v, 0) || 1;
            return labels.map((name, i) => {
              const pct = (values[i] / total) * 100;
              const barColor = CHART_COLORS[i % CHART_COLORS.length];
              return (
                <View key={`pie-${i}`} style={{ gap: 3 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                    }}
                  >
                    <Text style={{ fontSize: 12, color: theme.textColor }}>
                      {name}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: theme.mutedTextColor,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {`${formatStatistic(values[i])} (${formatStatistic(pct, 1)}%)`}
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: withAlpha(theme.textColor, 0.1),
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        height: "100%",
                        width: `${Math.min(100, Math.max(0, pct))}%`,
                        borderRadius: 4,
                        backgroundColor: barColor,
                      }}
                    />
                  </View>
                </View>
              );
            });
          })()}
        </View>
      ) : (
        <View style={{ gap: 4 }}>
          <View
            onLayout={handleLayout}
            style={{ height: chartHeight, width: "100%" }}
          >
            <Text
              style={{
                position: "absolute",
                left: 0,
                top: padTop - 6,
                width: axisLeft - 6,
                fontSize: 10,
                color: theme.mutedTextColor,
                textAlign: "right",
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatStatistic(max, 0, false)}
            </Text>
            <Text
              style={{
                position: "absolute",
                left: 0,
                top: padTop + plotHeight - 6,
                width: axisLeft - 6,
                fontSize: 10,
                color: theme.mutedTextColor,
                textAlign: "right",
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatStatistic(min, 0, false)}
            </Text>
            {[0, 0.5, 1].map((t) => {
              const y = padTop + t * plotHeight;
              return (
                <View
                  key={`grid-${t}`}
                  style={{
                    position: "absolute",
                    left: axisLeft,
                    right: padRight,
                    top: y,
                    height: StyleSheet.hairlineWidth,
                    backgroundColor: withAlpha(theme.textColor, 0.14),
                  }}
                />
              );
            })}
            {plotWidth > 0 && type === "bar"
              ? plotted.map((s, sIdx) => {
                  const barColor = CHART_COLORS[sIdx % CHART_COLORS.length];
                  const slot = plotWidth / labels.length;
                  const barW = Math.max(
                    4,
                    Math.min(20, (slot * 0.72) / Math.max(1, plotted.length)),
                  );
                  const groupW = barW * plotted.length;
                  return labels.map((_, i) => {
                    const raw = s.values[i];
                    if (!isFiniteNumber(raw)) return null;
                    const y = toY(raw);
                    const top = Math.min(y, zeroY);
                    const h = Math.max(1, Math.abs(zeroY - y));
                    const left =
                      toX(i) - groupW / 2 + sIdx * barW;
                    return (
                      <View
                        key={`b-${sIdx}-${i}`}
                        style={{
                          position: "absolute",
                          left,
                          top,
                          width: barW - 1,
                          height: h,
                          borderRadius: 2,
                          backgroundColor: barColor,
                        }}
                      />
                    );
                  });
                })
              : null}
            {plotWidth > 0 && type !== "bar"
              ? plotted.map((s, sIdx) => {
                  const lineColor = CHART_COLORS[sIdx % CHART_COLORS.length];
                  const fillColor = withAlpha(lineColor, 0.18);
                  const segments = splitFiniteSegments(
                    labels,
                    (_, i) => s.values[i],
                  );
                  return (
                    <View
                      key={`s-${sIdx}`}
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                    >
                      {segments.map((seg, segIdx) => {
                        const coords = seg.map((pt) => ({
                          x: toX(pt.index),
                          y: toY(pt.value),
                        }));
                        return (
                          <View
                            key={`seg-${sIdx}-${segIdx}`}
                            style={StyleSheet.absoluteFill}
                          >
                            {type === "area"
                              ? coords.slice(1).map((pt, i) => {
                                  const p0 = coords[i];
                                  const dx = pt.x - p0.x;
                                  const steps = Math.max(
                                    4,
                                    Math.min(40, Math.ceil(Math.abs(dx) / 2.5)),
                                  );
                                  const stripW = Math.abs(dx) / steps + 0.8;
                                  return Array.from(
                                    { length: steps },
                                    (_, k) => {
                                      const t = (k + 0.5) / steps;
                                      const x = p0.x + dx * t;
                                      const y = p0.y + (pt.y - p0.y) * t;
                                      const top = Math.min(y, zeroY);
                                      const h = Math.max(0, Math.abs(zeroY - y));
                                      return (
                                        <View
                                          key={`a-${sIdx}-${segIdx}-${i}-${k}`}
                                          style={{
                                            position: "absolute",
                                            left: x - stripW / 2,
                                            top,
                                            width: stripW,
                                            height: h,
                                            backgroundColor: fillColor,
                                          }}
                                        />
                                      );
                                    },
                                  );
                                })
                              : null}
                            {coords.slice(1).map((pt, i) => (
                              <LineSegment
                                key={`l-${sIdx}-${segIdx}-${i}`}
                                x1={coords[i].x}
                                y1={coords[i].y}
                                x2={pt.x}
                                y2={pt.y}
                                color={lineColor}
                                strokeWidth={2}
                              />
                            ))}
                            {coords.map((pt, i) => (
                              <View
                                key={`d-${sIdx}-${segIdx}-${i}`}
                                style={{
                                  position: "absolute",
                                  left: pt.x - 3,
                                  top: pt.y - 3,
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: lineColor,
                                }}
                              />
                            ))}
                          </View>
                        );
                      })}
                    </View>
                  );
                })
              : null}
          </View>
          <View
            style={{
              flexDirection: "row",
              paddingLeft: axisLeft,
              paddingRight: padRight,
            }}
          >
            {labels.map((name, i) => (
              <Text
                key={`x-${i}`}
                numberOfLines={1}
                style={{
                  flex: 1,
                  fontSize: 10,
                  color: theme.mutedTextColor,
                  textAlign: "center",
                  fontVariant: ["tabular-nums"],
                }}
              >
                {name}
              </Text>
            ))}
          </View>
        </View>
      )}
      {plotted.length > 0 && !circular ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
          }}
        >
          {plotted.map((s, idx) => (
            <View
              key={`leg-${idx}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                }}
              />
              <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
                {asText(s.name)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <View>
        <Pressable
          accessibilityRole="button"
          onPress={toggleExpanded}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingVertical: 4,
          }}
        >
          <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
            {dataExpanded ? "▾ 查看数据" : "▸ 查看数据"}
          </Text>
        </Pressable>
        {dataExpanded ? (
          <ChartDataTable labels={labels} series={series} theme={theme} />
        ) : null}
      </View>
    </View>
  );
}

export function DetailsView({
  summary,
  body,
  theme,
  open: controlledOpen,
  onToggle,
}: {
  summary: ReactNode;
  body: ReactNode[];
  theme: A2UIReactNativeTheme;
  open?: boolean;
  onToggle?: (next: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(Boolean(controlledOpen));
  const open = onToggle ? Boolean(controlledOpen) : localOpen;
  const toggle = () => {
    const next = !open;
    if (onToggle) onToggle(next);
    else setLocalOpen(next);
  };
  return (
    <View style={{ gap: 6, width: "100%" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingVertical: 4,
        }}
      >
        <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
          {open ? "▾" : "▸"}
        </Text>
        {summary}
      </Pressable>
      {open ? <View style={{ gap: 6 }}>{body}</View> : null}
    </View>
  );
}

export function BadgeView({
  label,
  variant,
  theme,
}: {
  label: string;
  variant: string;
  theme: A2UIReactNativeTheme;
}) {
  const normalized = variant.toLowerCase();
  const isSuccess = normalized === "success" || normalized === "ok";
  const isWarning = normalized === "warning" || normalized === "warn";
  const isDanger =
    normalized === "danger" ||
    normalized === "error" ||
    normalized === "destructive";
  const isInfo = normalized === "info";
  const fg = isSuccess
    ? "#22c55e"
    : isWarning
      ? "#eab308"
      : isDanger
        ? theme.dangerColor
        : isInfo
          ? theme.primaryColor
          : theme.textColor;
  const bg = withAlpha(fg, isSuccess || isWarning || isDanger || isInfo ? 0.14 : 0.08);
  const border = withAlpha(fg, isSuccess || isWarning || isDanger || isInfo ? 0.35 : 0.22);
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: "600", color: fg }}>
        {label}
      </Text>
    </View>
  );
}

export function TableView({
  label,
  columns,
  rows,
  theme,
}: {
  label: string;
  columns: Array<{ key: string; label?: unknown }>;
  rows: Array<Record<string, unknown>>;
  theme: A2UIReactNativeTheme;
}) {
  if (!columns.length) return null;
  return (
    <View style={{ gap: 6, width: "100%" }}>
      {label ? (
        <Text
          style={{ fontSize: 13, fontWeight: "600", color: theme.textColor }}
        >
          {label}
        </Text>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View
          style={{
            minWidth: "100%",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.borderColor,
            borderRadius: Math.max(6, theme.borderRadius - 4),
            overflow: "hidden",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              backgroundColor: withAlpha(theme.textColor, 0.06),
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.borderColor,
            }}
          >
            {columns.map((col, idx) => (
              <Text
                key={`th-${col.key || idx}`}
                numberOfLines={1}
                style={{
                  minWidth: 88,
                  flex: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  fontSize: 12,
                  fontWeight: "600",
                  color: theme.mutedTextColor,
                }}
              >
                {asText(col.label ?? col.key)}
              </Text>
            ))}
          </View>
          {rows.length ? (
            rows.map((row, rIdx) => (
              <View
                key={`tr-${rIdx}`}
                style={{
                  flexDirection: "row",
                  borderBottomWidth:
                    rIdx < rows.length - 1 ? StyleSheet.hairlineWidth : 0,
                  borderBottomColor: theme.borderColor,
                }}
              >
                {columns.map((col, cIdx) => {
                  const val = row?.[col.key];
                  return (
                    <Text
                      key={`td-${rIdx}-${cIdx}`}
                      style={{
                        minWidth: 88,
                        flex: 1,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        fontSize: 12,
                        color: theme.textColor,
                      }}
                    >
                      {val == null ? "—" : String(val)}
                    </Text>
                  );
                })}
              </View>
            ))
          ) : (
            <Text
              style={{
                paddingHorizontal: 10,
                paddingVertical: 12,
                fontSize: 12,
                color: theme.mutedTextColor,
              }}
            >
              暂无数据
            </Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

export function createDefaultRNRegistry(
  theme: A2UIReactNativeTheme,
): Record<string, (ctx: RenderContext) => ReactNode> {
  return {
    Badge: (ctx) => {
      const { component: c, resolve } = ctx;
      const text = asText(resolve(c.text ?? c.label));
      const variant = asText(resolve(c.variant ?? c.tone ?? "default"));
      return <BadgeView label={text} variant={variant} theme={theme} />;
    },
    Statistic: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const prefix = asText(resolve(c.prefix));
      const unit = asText(resolve(c.unit));
      return (
        <View style={{ gap: 4 }}>
          {label ? (
            <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
              {label}
            </Text>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "baseline",
              flexWrap: "wrap",
              gap: 3,
            }}
          >
            {prefix ? (
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "600",
                  color: theme.textColor,
                }}
              >
                {prefix}
              </Text>
            ) : null}
            <Text
              style={{
                fontSize: 26,
                fontWeight: "700",
                color: theme.textColor,
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatStatistic(value, c.precision, c.grouping)}
            </Text>
            {unit ? (
              <Text style={{ fontSize: 13, color: theme.mutedTextColor }}>
                {unit}
              </Text>
            ) : null}
          </View>
        </View>
      );
    },
    Trend: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const unit = asText(resolve(c.unit));
      const direction = !isFiniteNumber(value)
        ? "unknown"
        : value > 0
          ? "up"
          : value < 0
            ? "down"
            : "flat";
      const sentiment =
        direction === "unknown" || direction === "flat"
          ? "neutral"
          : value > 0 === (c.positiveIsGood !== false)
            ? "good"
            : "bad";
      const color =
        sentiment === "good"
          ? "#22c55e"
          : sentiment === "bad"
            ? theme.dangerColor
            : theme.mutedTextColor;
      const arrow = direction === "up" ? "↑" : direction === "down" ? "↓" : "−";
      const sign = isFiniteNumber(value) && value > 0 ? "+" : "";
      return (
        <Text style={{ fontSize: 12, fontWeight: "500", color }}>
          {`${arrow} ${label}${label ? " " : ""}${sign}${formatStatistic(value, c.precision)}${unit}`}
        </Text>
      );
    },
    Meter: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const unit = asText(resolve(c.unit));
      const min = isFiniteNumber(c.min) ? c.min : 0;
      const max = isFiniteNumber(c.max) ? c.max : 100;
      if (!isFiniteNumber(value) || max <= min) {
        return (
          <View style={{ gap: 4 }}>
            {label ? (
              <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
                {label}
              </Text>
            ) : null}
            <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
              暂无数据
            </Text>
          </View>
        );
      }
      const clamped = Math.min(max, Math.max(min, value));
      const pct = ((clamped - min) / (max - min)) * 100;
      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text style={{ fontSize: 12, color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          <View
            style={{
              height: 8,
              borderRadius: 4,
              backgroundColor: withAlpha(theme.textColor, 0.12),
              overflow: "hidden",
            }}
          >
            <View
              style={{
                height: "100%",
                width: `${pct}%`,
                borderRadius: 4,
                backgroundColor: theme.primaryColor,
              }}
            />
          </View>
          <Text
            style={{
              fontSize: 12,
              color: theme.mutedTextColor,
              fontVariant: ["tabular-nums"],
            }}
          >
            {`${formatStatistic(value)} / ${formatStatistic(max)}${unit}`}
          </Text>
        </View>
      );
    },
    DescriptionList: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.label));
      const items = resolve(c.items);
      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: theme.textColor,
              }}
            >
              {label}
            </Text>
          ) : null}
          {Array.isArray(items) && items.length ? (
            <View
              style={{
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.borderColor,
              }}
            >
              {items.map((item: any, idx: number) => (
                <View
                  key={`dl-${idx}`}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                    paddingVertical: 8,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.borderColor,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      color: theme.mutedTextColor,
                      flexShrink: 0,
                    }}
                  >
                    {asText(item?.label)}
                  </Text>
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12,
                      fontWeight: "500",
                      color: theme.textColor,
                      textAlign: "right",
                    }}
                  >
                    {item?.value == null ? "—" : asText(item.value)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>
              暂无数据
            </Text>
          )}
        </View>
      );
    },
    Sparkline: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.label));
      const data = resolve(c.values);
      return (
        <SparklineView
          label={label}
          values={Array.isArray(data) ? data : []}
          theme={theme}
          color={CHART_COLORS[0]}
        />
      );
    },
    Chart: (ctx) => {
      const { component: c, resolve, client, surfaceId, scope, viewKey } = ctx;
      const key = viewKey ?? JSON.stringify([c.id, scope]);
      const view = client.getViewState(surfaceId, key);
      const label = asText(resolve(c.label));
      const rawLabels = resolve(c.labels);
      const rawSeries = resolve(c.series);
      const labels: string[] = Array.isArray(rawLabels)
        ? rawLabels.map(asText)
        : [];
      const series = Array.isArray(rawSeries)
        ? rawSeries.filter((s: any) => s && Array.isArray(s.values))
        : [];
      return (
        <ChartView
          expanded={view.open}
          label={label}
          onToggleExpanded={(next) =>
            client.setViewState(surfaceId, key, { ...view, open: next })
          }
          series={series}
          theme={theme}
          type={asText(c.type || "line")}
          labels={labels}
        />
      );
    },
    Table: (ctx) => {
      const { component: c, resolve } = ctx;
      const label = asText(resolve(c.caption ?? c.label));
      const columns = Array.isArray(c.columns)
        ? c.columns.map((col: any) => ({
            ...col,
            label: resolve(col?.label ?? col?.key),
          }))
        : [];
      const rows = resolve(c.rows);
      return (
        <TableView
          label={label}
          columns={columns}
          rows={Array.isArray(rows) ? rows : []}
          theme={theme}
        />
      );
    },
  };
}
