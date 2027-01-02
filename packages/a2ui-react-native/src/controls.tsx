import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch as RNSwitch,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import type { RenderContext } from "@personai/agent-ui-a2ui-core";
import type { A2UIReactNativeTheme } from "./index";

export interface RNControlOptions {
  readOnly: boolean;
  disabled: boolean;
}

const asText = (value: unknown): string => (value == null ? "" : String(value));

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isBound = (c: any): boolean =>
  Boolean(c.value && typeof c.value === "object" && typeof c.value.path === "string");

const dateKey = (d: Date): string => d.toISOString().slice(0, 10);

const validDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  dateKey(new Date(v)) === v;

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

function getViewKey(ctx: RenderContext): string {
  return ctx.viewKey ?? JSON.stringify([ctx.component.id, ctx.scope]);
}

function getView(ctx: RenderContext) {
  return ctx.client.getViewState(ctx.surfaceId, getViewKey(ctx));
}

function setView(ctx: RenderContext, next: Record<string, any>) {
  ctx.client.setViewState(ctx.surfaceId, getViewKey(ctx), next);
}

function dedupeOptions(raw: unknown): any[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((option) => {
    const key = JSON.stringify(option);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function OverlayModal({
  visible,
  onClose,
  title,
  theme,
  mode = "center",
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  theme: A2UIReactNativeTheme;
  mode?: "center" | "sheet";
  children: ReactNode;
}) {
  return (
    <Modal
      animationType={mode === "sheet" ? "slide" : "fade"}
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0, 0, 0, 0.45)",
          justifyContent: mode === "sheet" ? "flex-end" : "center",
          padding: mode === "sheet" ? 0 : 20,
        }}
      >
        <Pressable
          accessibilityLabel="关闭"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={{
            backgroundColor: theme.surfaceColor,
            borderColor: theme.borderColor,
            borderWidth: 1,
            borderRadius: mode === "sheet" ? 16 : theme.borderRadius + 2,
            borderBottomLeftRadius: mode === "sheet" ? 0 : theme.borderRadius + 2,
            borderBottomRightRadius: mode === "sheet" ? 0 : theme.borderRadius + 2,
            maxHeight: "82%",
            padding: 16,
            gap: 12,
          }}
        >
          {title ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <Text
                numberOfLines={2}
                style={{
                  flex: 1,
                  fontSize: 16,
                  fontWeight: "600",
                  color: theme.textColor,
                }}
              >
                {title}
              </Text>
              <Pressable
                accessibilityLabel="关闭"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={{ paddingHorizontal: 6, paddingVertical: 2 }}
              >
                <Text style={{ fontSize: 20, color: theme.mutedTextColor }}>×</Text>
              </Pressable>
            </View>
          ) : null}
          <ScrollView
            contentContainerStyle={{ gap: 10 }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
  variant = "default",
  theme,
  accessibilityRole = "button",
  accessibilityState,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "default" | "primary" | "ghost";
  theme: A2UIReactNativeTheme;
  accessibilityRole?: "button" | "menuitem" | "tab";
  accessibilityState?: Record<string, boolean>;
  style?: Record<string, unknown>;
}) {
  const isPrimary = variant === "primary";
  const isGhost = variant === "ghost";
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ disabled: Boolean(disabled), ...accessibilityState }}
      disabled={disabled}
      onPress={() => {
        if (!disabled) onPress();
      }}
      style={[
        {
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: isPrimary
            ? theme.primaryColor
            : isGhost
              ? "transparent"
              : theme.surfaceColor,
          borderColor: isPrimary
            ? theme.primaryColor
            : isGhost
              ? "transparent"
              : theme.borderColor,
          borderRadius: theme.borderRadius,
          borderWidth: isGhost ? 0 : 1,
          opacity: disabled ? 0.45 : 1,
          paddingHorizontal: 14,
          paddingVertical: 9,
        },
        style,
      ]}
    >
      <Text
        style={{
          color: isPrimary ? theme.primaryTextColor : theme.textColor,
          fontSize: 14,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function SliderControl({
  label,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
  theme,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onChange: (next: number) => void;
  theme: A2UIReactNativeTheme;
}) {
  const [width, setWidth] = useState(0);
  const trackXRef = useRef(0);
  const widthRef = useRef(0);

  const clamped = Math.min(max, Math.max(min, value));
  const span = max - min || 1;
  const ratio = (clamped - min) / span;

  const snapFromLocation = (locationX: number) => {
    const w = widthRef.current;
    if (disabled || w <= 0 || max <= min) return;
    const rawRatio = Math.min(1, Math.max(0, locationX / w));
    const rawValue = min + rawRatio * (max - min);
    const snapped = min + Math.round((rawValue - min) / step) * step;
    const finalVal = Math.min(max, Math.max(min, Number(snapped.toPrecision(12))));
    onChange(finalVal);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          snapFromLocation(evt.nativeEvent.locationX);
        },
        onPanResponderMove: (evt: GestureResponderEvent) => {
          if (trackXRef.current > 0) {
            snapFromLocation(evt.nativeEvent.pageX - trackXRef.current);
          } else {
            snapFromLocation(evt.nativeEvent.locationX);
          }
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, min, max, step],
  );

  const trackRef = useRef<any>(null);
  const handleLayout = (event: LayoutChangeEvent) => {
    const w = event.nativeEvent.layout.width;
    widthRef.current = w;
    setWidth(w);
    trackRef.current?.measureInWindow?.((x: number) => {
      trackXRef.current = x;
    });
  };

  const thumbSize = 20;
  const thumbLeft = Math.max(0, Math.min(width - thumbSize, ratio * width - thumbSize / 2));

  return (
    <View style={{ gap: 6, width: "100%", opacity: disabled ? 0.55 : 1 }}>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        {label ? (
          <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textColor }}>
            {label}
          </Text>
        ) : (
          <View />
        )}
        <Text
          style={{
            fontSize: 13,
            color: theme.mutedTextColor,
            fontVariant: ["tabular-nums"],
          }}
        >
          {String(clamped)}
        </Text>
      </View>
      <View
        ref={trackRef}
        accessibilityLabel={label || "滑块"}
        accessibilityRole="adjustable"
        accessibilityValue={{ min, max, now: clamped }}
        onLayout={handleLayout}
        style={{
          height: 32,
          justifyContent: "center",
          width: "100%",
        }}
        {...panResponder.panHandlers}
      >
        <View
          pointerEvents="none"
          style={{
            height: 4,
            borderRadius: 2,
            backgroundColor: withAlpha(theme.textColor, 0.16),
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: "100%",
              width: `${Math.round(ratio * 100)}%`,
              backgroundColor: theme.primaryColor,
            }}
          />
        </View>
        {width > 0 ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: thumbLeft,
              width: thumbSize,
              height: thumbSize,
              borderRadius: thumbSize / 2,
              backgroundColor: theme.surfaceColor,
              borderWidth: 2,
              borderColor: theme.primaryColor,
            }}
          />
        ) : null}
      </View>
    </View>
  );
}

function CalendarControl({
  value,
  month,
  min,
  max,
  disabled,
  onSelectDate,
  onShiftMonth,
  theme,
}: {
  value: unknown;
  month: string;
  min?: string;
  max?: string;
  disabled: boolean;
  onSelectDate: (day: string) => void;
  onShiftMonth: (nextMonth: string) => void;
  theme: A2UIReactNativeTheme;
}) {
  const today = dateKey(new Date());
  const first = new Date(month);
  const year = first.getUTCFullYear();
  const m = first.getUTCMonth();
  const shift = (delta: number) =>
    onShiftMonth(dateKey(new Date(Date.UTC(year, m + delta, 1))));
  const start = new Date(Date.UTC(year, m, 1 - first.getUTCDay()));
  const dayDisabled = (day: string) =>
    disabled || Boolean(min && day < min) || Boolean(max && day > max);

  const weeks = Array.from({ length: 6 }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => {
      const d = new Date(start);
      d.setUTCDate(d.getUTCDate() + row * 7 + col);
      return { date: d, key: dateKey(d), outside: d.getUTCMonth() !== m };
    }),
  );

  return (
    <View style={{ gap: 8, width: "100%" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <ActionButton
          label="‹"
          onPress={() => shift(-1)}
          theme={theme}
          variant="ghost"
          style={{ paddingHorizontal: 12, paddingVertical: 4 }}
        />
        <Text style={{ fontSize: 14, fontWeight: "600", color: theme.textColor }}>
          {`${year} 年 ${m + 1} 月`}
        </Text>
        <ActionButton
          label="›"
          onPress={() => shift(1)}
          theme={theme}
          variant="ghost"
          style={{ paddingHorizontal: 12, paddingVertical: 4 }}
        />
      </View>
      <View style={{ flexDirection: "row" }}>
        {["日", "一", "二", "三", "四", "五", "六"].map((dayLabel) => (
          <Text
            key={dayLabel}
            style={{
              flex: 1,
              textAlign: "center",
              fontSize: 12,
              fontWeight: "600",
              color: theme.mutedTextColor,
              paddingVertical: 4,
            }}
          >
            {dayLabel}
          </Text>
        ))}
      </View>
      {weeks.map((week, rowIdx) => (
        <View key={`w-${rowIdx}`} style={{ flexDirection: "row" }}>
          {week.map((day) => {
            const isSelected = value === day.key;
            const isToday = day.key === today;
            const off = dayDisabled(day.key);
            return (
              <Pressable
                key={day.key}
                accessibilityLabel={day.key}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected, disabled: off }}
                disabled={off}
                onPress={() => onSelectDate(day.key)}
                style={{
                  flex: 1,
                  aspectRatio: 1,
                  maxHeight: 40,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  backgroundColor: isSelected ? theme.primaryColor : "transparent",
                  borderWidth: isToday && !isSelected ? 1 : 0,
                  borderColor: theme.primaryColor,
                  opacity: off ? 0.35 : day.outside ? 0.45 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: isSelected || isToday ? "600" : "400",
                    color: isSelected ? theme.primaryTextColor : theme.textColor,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {String(day.date.getUTCDate())}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TimeStepperControl({
  value,
  disabled,
  onChange,
  theme,
}: {
  value: string;
  disabled: boolean;
  onChange: (time: string) => void;
  theme: A2UIReactNativeTheme;
}) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  const hour = match ? Math.min(23, Math.max(0, Number(match[1]))) : 9;
  const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");
  const emit = (h: number, m: number) => onChange(`${pad(h)}:${pad(m)}:00`);
  const stepButton = (text: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        borderWidth: 1,
        borderColor: theme.borderColor,
        borderRadius: theme.borderRadius,
        paddingHorizontal: 12,
        paddingVertical: 6,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ fontSize: 16, fontWeight: "600", color: theme.textColor }}>
        {text}
      </Text>
    </Pressable>
  );

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        paddingVertical: 8,
      }}
    >
      <View style={{ alignItems: "center", gap: 6 }}>
        {stepButton("+", () => emit((hour + 1) % 24, minute))}
        <Text
          style={{
            fontSize: 20,
            fontWeight: "600",
            color: theme.textColor,
            fontVariant: ["tabular-nums"],
          }}
        >
          {pad(hour)}
        </Text>
        {stepButton("−", () => emit((hour + 23) % 24, minute))}
      </View>
      <Text style={{ fontSize: 20, fontWeight: "600", color: theme.mutedTextColor }}>
        :
      </Text>
      <View style={{ alignItems: "center", gap: 6 }}>
        {stepButton("+", () => emit(hour, (minute + 5) % 60))}
        <Text
          style={{
            fontSize: 20,
            fontWeight: "600",
            color: theme.textColor,
            fontVariant: ["tabular-nums"],
          }}
        >
          {pad(minute)}
        </Text>
        {stepButton("−", () => emit(hour, (minute + 55) % 60))}
      </View>
    </View>
  );
}

function ResizableControl({
  first,
  second,
  size,
  onResize,
  theme,
}: {
  first: ReactNode;
  second: ReactNode;
  size: number;
  onResize: (next: number) => void;
  theme: A2UIReactNativeTheme;
}) {
  const widthRef = useRef(0);
  const startSizeRef = useRef(size);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startSizeRef.current = size;
        },
        onPanResponderMove: (_evt, gestureState) => {
          const w = widthRef.current;
          if (w <= 0) return;
          const next = startSizeRef.current + (gestureState.dx / w) * 100;
          onResize(Math.max(10, Math.min(90, Math.round(next))));
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [size],
  );

  const clamped = Math.max(10, Math.min(90, size));

  return (
    <View
      onLayout={(e) => {
        widthRef.current = e.nativeEvent.layout.width;
      }}
      style={{ flexDirection: "row", width: "100%", alignItems: "stretch" }}
    >
      <View style={{ flex: clamped, minWidth: 0 }}>{first}</View>
      <View
        accessibilityLabel="调整面板宽度"
        accessibilityRole="adjustable"
        style={{
          width: 16,
          alignItems: "center",
          justifyContent: "center",
        }}
        {...panResponder.panHandlers}
      >
        <View
          style={{
            width: 3,
            height: 28,
            borderRadius: 2,
            backgroundColor: theme.borderColor,
          }}
        />
      </View>
      <View style={{ flex: 100 - clamped, minWidth: 0 }}>{second}</View>
    </View>
  );
}

function DataTableControl({
  ctx,
  theme,
}: {
  ctx: RenderContext;
  theme: A2UIReactNativeTheme;
}) {
  const { component: c, resolve } = ctx;
  const label = asText(resolve(c.label ?? c.caption));
  const columns: any[] = Array.isArray(c.columns) ? c.columns : [];
  const rawRows = resolve(c.rows);
  const pageSize = Math.max(1, isFiniteNumber(c.pageSize) ? c.pageSize : 5);
  const view = getView(ctx);

  const sorted = Array.isArray(rawRows) ? [...rawRows] : [];
  if (view.sort) {
    sorted.sort((a, b) => {
      const x = a?.[view.sort!];
      const y = b?.[view.sort!];
      const cmp =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : asText(x).localeCompare(asText(y), "zh-CN", { numeric: true });
      return view.desc ? -cmp : cmp;
    });
  }
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(view.tab ?? 0, pages - 1);
  const pageRows = sorted.slice(page * pageSize, (page + 1) * pageSize);

  if (!columns.length) return null;

  return (
    <View style={{ gap: 8, width: "100%" }}>
      {label ? (
        <Text style={{ fontSize: 13, fontWeight: "600", color: theme.textColor }}>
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
            {columns.map((col, idx) => {
              const active = view.sort === col.key;
              const indicator = active ? (view.desc ? " ▼" : " ▲") : "";
              return (
                <Pressable
                  key={`dth-${col.key || idx}`}
                  accessibilityRole="button"
                  onPress={() =>
                    setView(ctx, {
                      ...view,
                      sort: col.key,
                      desc: active ? !view.desc : false,
                      tab: 0,
                    })
                  }
                  style={{
                    minWidth: 96,
                    flex: 1,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: active ? theme.primaryColor : theme.mutedTextColor,
                    }}
                  >
                    {`${asText(resolve(col.label ?? col.key))}${indicator}`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {pageRows.length ? (
            pageRows.map((row, rIdx) => (
              <View
                key={`dtr-${rIdx}`}
                style={{
                  flexDirection: "row",
                  borderBottomWidth:
                    rIdx < pageRows.length - 1 ? StyleSheet.hairlineWidth : 0,
                  borderBottomColor: theme.borderColor,
                }}
              >
                {columns.map((col, cIdx) => {
                  const val = row?.[col.key];
                  return (
                    <Text
                      key={`dtd-${rIdx}-${cIdx}`}
                      style={{
                        minWidth: 96,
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
      {pages > 1 ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
          }}
        >
          <ActionButton
            disabled={page === 0}
            label="上一页"
            onPress={() => setView(ctx, { ...view, tab: page - 1 })}
            theme={theme}
            style={{ paddingHorizontal: 10, paddingVertical: 5 }}
          />
          <Text
            style={{
              fontSize: 12,
              color: theme.mutedTextColor,
              fontVariant: ["tabular-nums"],
            }}
          >
            {`${page + 1} / ${pages}`}
          </Text>
          <ActionButton
            disabled={page >= pages - 1}
            label="下一页"
            onPress={() => setView(ctx, { ...view, tab: page + 1 })}
            theme={theme}
            style={{ paddingHorizontal: 10, paddingVertical: 5 }}
          />
        </View>
      ) : null}
    </View>
  );
}

function ComboboxControl({
  ctx,
  options,
  theme,
  readOnly,
}: {
  ctx: RenderContext;
  options: any[];
  theme: A2UIReactNativeTheme;
  readOnly: boolean;
}) {
  const { component: c, resolve, setValue, dispatch } = ctx;
  const label = asText(resolve(c.label));
  const value = resolve(c.value);
  const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
  const isCommand = c.component === "Command";
  const view = getView(ctx);
  const open = isCommand || Boolean(view.open);
  const selected = options.find((o) => o.value === value);
  const query = view.query ?? "";
  const matches = options.filter((o) =>
    asText(resolve(o.label)).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );

  const choose = (option: any) => {
    if (disabled || option.disabled) return;
    setValue(option.value);
    setView(ctx, { ...view, open: false, query: undefined, tab: 0 });
    if (c.action) dispatch();
  };

  return (
    <View style={{ gap: 6, width: "100%" }}>
      {label ? (
        <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textColor }}>
          {label}
        </Text>
      ) : null}
      <TextInput
        accessibilityLabel={label || "选项"}
        editable={!disabled}
        onBlur={() => {
          if (!isCommand) {
            setTimeout(() => {
              setView(ctx, { ...getView(ctx), open: false, query: undefined });
            }, 150);
          }
        }}
        onChangeText={(text) =>
          setView(ctx, { ...view, query: text, open: true, tab: 0 })
        }
        onFocus={() => setView(ctx, { ...view, open: true })}
        placeholder={asText(resolve(c.placeholder)) || "输入搜索…"}
        placeholderTextColor={theme.mutedTextColor}
        style={{
          borderColor: theme.borderColor,
          borderRadius: theme.borderRadius,
          borderWidth: 1,
          color: theme.textColor,
          fontSize: 15,
          minHeight: 42,
          opacity: disabled ? 0.5 : 1,
          paddingHorizontal: 10,
          paddingVertical: 8,
        }}
        value={
          view.query ?? (isCommand ? "" : asText(resolve(selected?.label)))
        }
      />
      {open ? (
        <View
          style={{
            borderWidth: 1,
            borderColor: theme.borderColor,
            borderRadius: theme.borderRadius,
            backgroundColor: theme.surfaceColor,
            overflow: "hidden",
          }}
        >
          {matches.length ? (
            matches.map((o, i) => {
              const isSelected = value === o.value;
              const off = disabled || Boolean(o.disabled);
              return (
                <Pressable
                  key={`cb-${i}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected, disabled: off }}
                  disabled={off}
                  onPress={() => choose(o)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    backgroundColor: isSelected
                      ? withAlpha(theme.primaryColor, 0.12)
                      : "transparent",
                    borderBottomWidth:
                      i < matches.length - 1 ? StyleSheet.hairlineWidth : 0,
                    borderBottomColor: theme.borderColor,
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: isSelected ? "600" : "400",
                      color: isSelected ? theme.primaryColor : theme.textColor,
                    }}
                  >
                    {asText(resolve(o.label))}
                  </Text>
                  {isSelected ? (
                    <Text style={{ color: theme.primaryColor, fontSize: 14 }}>✓</Text>
                  ) : null}
                </Pressable>
              );
            })
          ) : (
            <Text
              style={{
                padding: 12,
                fontSize: 13,
                color: theme.mutedTextColor,
              }}
            >
              暂无数据
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

function AvatarControl({
  name,
  url,
  size,
  theme,
}: {
  name: string;
  url?: string;
  size: string;
  theme: A2UIReactNativeTheme;
}) {
  const [failed, setFailed] = useState(false);
  const dim = size === "small" ? 28 : size === "large" ? 56 : 40;
  const initials = Array.from(name.trim()).slice(0, 2).join("").toUpperCase();
  const safeUrl =
    url && /^https?:\/\//i.test(url.trim()) ? url.trim() : undefined;

  if (safeUrl && !failed) {
    return (
      <Image
        accessibilityLabel={name}
        onError={() => setFailed(true)}
        source={{ uri: safeUrl }}
        style={{
          width: dim,
          height: dim,
          borderRadius: dim / 2,
          backgroundColor: withAlpha(theme.textColor, 0.08),
        }}
      />
    );
  }
  return (
    <View
      accessibilityLabel={name}
      accessibilityRole="image"
      style={{
        width: dim,
        height: dim,
        borderRadius: dim / 2,
        backgroundColor: withAlpha(theme.primaryColor, 0.16),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          color: theme.primaryColor,
          fontSize: Math.round(dim * 0.36),
          fontWeight: "600",
        }}
      >
        {initials}
      </Text>
    </View>
  );
}

export function createRNControlsRegistry(
  theme: A2UIReactNativeTheme,
  options: RNControlOptions,
  renderNode: (ctx: RenderContext, id: string, localTrigger?: () => void) => ReactNode,
): Record<string, (ctx: RenderContext) => ReactNode> {
  const readOnly = options.readOnly || options.disabled;

  return {
    CheckBox: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const checked = resolve(c.value) === true;
      const label = asText(resolve(c.label));
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled }}
          disabled={disabled}
          onPress={() => setValue(!checked)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingVertical: 4,
            opacity: disabled ? 0.55 : 1,
          }}
        >
          <View
            style={{
              width: 20,
              height: 20,
              borderRadius: 5,
              borderWidth: 1.5,
              borderColor: checked ? theme.primaryColor : theme.borderColor,
              backgroundColor: checked ? theme.primaryColor : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {checked ? (
              <Text style={{ color: theme.primaryTextColor, fontSize: 12 }}>✓</Text>
            ) : null}
          </View>
          {label ? (
            <Text style={{ fontSize: 15, color: theme.textColor, flexShrink: 1 }}>
              {label}
            </Text>
          ) : null}
        </Pressable>
      );
    },

    Switch: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const checked = resolve(c.value) === true;
      const label = asText(resolve(c.label));
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked, disabled }}
          disabled={disabled}
          onPress={() => setValue(!checked)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingVertical: 4,
            opacity: disabled ? 0.55 : 1,
          }}
        >
          {label ? (
            <Text style={{ fontSize: 15, color: theme.textColor, flex: 1 }}>
              {label}
            </Text>
          ) : null}
          <RNSwitch
            disabled={disabled}
            onValueChange={(next) => setValue(next)}
            thumbColor={theme.surfaceColor}
            trackColor={{
              false: withAlpha(theme.textColor, 0.2),
              true: theme.primaryColor,
            }}
            value={checked}
          />
        </Pressable>
      );
    },

    ChoicePicker: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const multiple = c.variant === "multipleSelection";
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      const opts = dedupeOptions(c.options);
      const current = Array.isArray(value) ? value : [];
      return (
        <View style={{ gap: 6, width: "100%", opacity: disabled ? 0.6 : 1 }}>
          {label ? (
            <Text style={{ fontSize: 13, fontWeight: "600", color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          {opts.map((o, i) => {
            const selected = current.includes(o.value);
            return (
              <Pressable
                key={`cp-${i}`}
                accessibilityRole={multiple ? "checkbox" : "radio"}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (multiple) {
                    setValue(
                      selected
                        ? current.filter((x) => x !== o.value)
                        : [...new Set([...current, o.value])],
                    );
                  } else {
                    setValue([o.value]);
                  }
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingVertical: 5,
                }}
              >
                <View
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: multiple ? 5 : 10,
                    borderWidth: 1.5,
                    borderColor: selected ? theme.primaryColor : theme.borderColor,
                    backgroundColor: selected ? theme.primaryColor : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {selected ? (
                    <Text style={{ color: theme.primaryTextColor, fontSize: 11 }}>
                      {multiple ? "✓" : "●"}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ fontSize: 15, color: theme.textColor, flexShrink: 1 }}>
                  {asText(resolve(o.label))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    },

    Slider: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const label = asText(resolve(c.label));
      const min = isFiniteNumber(c.min) ? c.min : 0;
      const max = isFiniteNumber(c.max) ? c.max : 100;
      const step = isFiniteNumber(c.step) && c.step > 0 ? c.step : 1;
      const raw = resolve(c.value);
      const value = isFiniteNumber(raw) ? raw : min;
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c) || min > max;
      return (
        <SliderControl
          disabled={disabled}
          label={label}
          max={max}
          min={min}
          onChange={setValue}
          step={step}
          theme={theme}
          value={value}
        />
      );
    },

    Calendar: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const view = getView(ctx);
      const today = dateKey(new Date());
      const selected = validDate(value) ? value : today;
      const month = validDate(view.month)
        ? view.month!
        : `${selected.slice(0, 7)}-01`;
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text style={{ fontSize: 13, fontWeight: "600", color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          <CalendarControl
            disabled={disabled}
            max={typeof c.max === "string" ? c.max : undefined}
            min={typeof c.min === "string" ? c.min : undefined}
            month={month}
            onSelectDate={(day) => setValue(day)}
            onShiftMonth={(nextMonth) => setView(ctx, { ...view, month: nextMonth })}
            theme={theme}
            value={value}
          />
        </View>
      );
    },

    DatePicker: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      const today = dateKey(new Date());
      const selected = validDate(value) ? value : today;
      const month = validDate(view.month)
        ? view.month!
        : `${selected.slice(0, 7)}-01`;
      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          <ActionButton
            disabled={disabled}
            label={validDate(value) ? value : label || "选择日期"}
            onPress={() => setView(ctx, { ...view, open: true })}
            theme={theme}
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "选择日期"}
            visible={open}
          >
            <CalendarControl
              disabled={disabled}
              max={typeof c.max === "string" ? c.max : undefined}
              min={typeof c.min === "string" ? c.min : undefined}
              month={month}
              onSelectDate={(day) => {
                setValue(day);
                setView(ctx, { ...view, open: false });
              }}
              onShiftMonth={(nextMonth) => setView(ctx, { ...view, month: nextMonth })}
              theme={theme}
              value={value}
            />
          </OverlayModal>
        </View>
      );
    },

    DateTimeInput: (ctx) => {
      const { component: c, resolve, setValue } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const enableDate = Boolean(c.enableDate);
      const enableTime = Boolean(c.enableTime);
      const disabled =
        readOnly || Boolean(c.disabled) || !isBound(c) || (!enableDate && !enableTime);
      const mode: "date" | "time" | "datetime" =
        enableDate && enableTime ? "datetime" : enableTime ? "time" : "date";

      const displayValue = (() => {
        if (typeof value !== "string" || !value) {
          return mode === "time" ? "选择时间" : mode === "datetime" ? "选择日期时间" : "选择日期";
        }
        if (mode === "datetime") {
          const d = new Date(value);
          if (Number.isFinite(d.getTime())) {
            const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
            return local.toISOString().slice(0, 16).replace("T", " ");
          }
        }
        return value;
      })();

      const today = dateKey(new Date());
      const currentDate =
        typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)
          ? value.slice(0, 10)
          : today;
      const currentTime =
        typeof value === "string" && /T(\d{2}:\d{2})/.test(value)
          ? /T(\d{2}:\d{2})/.exec(value)![1]
          : typeof value === "string" && /^\d{2}:\d{2}/.test(value)
            ? value.slice(0, 5)
            : "09:00";
      const month = validDate(view.month)
        ? view.month!
        : `${currentDate.slice(0, 7)}-01`;

      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          <ActionButton
            disabled={disabled}
            label={displayValue}
            onPress={() => setView(ctx, { ...view, open: true })}
            theme={theme}
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || displayValue}
            visible={open}
          >
            {enableDate ? (
              <CalendarControl
                disabled={disabled}
                max={typeof resolve(c.max) === "string" ? resolve(c.max).slice(0, 10) : undefined}
                min={typeof resolve(c.min) === "string" ? resolve(c.min).slice(0, 10) : undefined}
                month={month}
                onSelectDate={(day) => {
                  if (mode === "date") {
                    setValue(day);
                    setView(ctx, { ...view, open: false });
                  } else {
                    const combined = new Date(`${day}T${currentTime}:00`);
                    setValue(Number.isFinite(combined.getTime()) ? combined.toISOString() : day);
                  }
                }}
                onShiftMonth={(nextMonth) => setView(ctx, { ...view, month: nextMonth })}
                theme={theme}
                value={currentDate}
              />
            ) : null}
            {enableTime ? (
              <TimeStepperControl
                disabled={disabled}
                onChange={(t) => {
                  if (mode === "time") {
                    setValue(t);
                  } else {
                    const combined = new Date(`${currentDate}T${t}`);
                    setValue(Number.isFinite(combined.getTime()) ? combined.toISOString() : t);
                  }
                }}
                theme={theme}
                value={currentTime}
              />
            ) : null}
            {mode !== "date" ? (
              <ActionButton
                label="完成"
                onPress={() => setView(ctx, { ...view, open: false })}
                theme={theme}
                variant="primary"
              />
            ) : null}
          </OverlayModal>
        </View>
      );
    },

    Modal: (ctx) => {
      const { component: c, resolve } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const title = asText(resolve(c.title ?? c.label)) || "对话框";
      return (
        <View style={{ width: "100%" }}>
          {c.trigger
            ? renderNode(ctx, c.trigger, () => setView(ctx, { ...view, open: true }))
            : null}
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={title}
            visible={open}
          >
            {open && c.content ? renderNode(ctx, c.content) : null}
          </OverlayModal>
        </View>
      );
    },

    Drawer: (ctx) => {
      const { component: c, resolve } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const title = asText(resolve(c.title)) || asText(resolve(c.label));
      const description = asText(resolve(c.description));
      return (
        <View style={{ width: "100%" }}>
          <ActionButton
            label={asText(resolve(c.label)) || "打开"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={title}
            visible={open}
          >
            {description ? (
              <Text style={{ fontSize: 13, color: theme.mutedTextColor }}>
                {description}
              </Text>
            ) : null}
            {open && c.child ? renderNode(ctx, c.child) : null}
            <ActionButton
              label="关闭"
              onPress={() => setView(ctx, { ...view, open: false })}
              theme={theme}
            />
          </OverlayModal>
        </View>
      );
    },

    Sheet: (ctx) => {
      const { component: c, resolve } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const title = asText(resolve(c.title)) || asText(resolve(c.label));
      const description = asText(resolve(c.description));
      return (
        <View style={{ width: "100%" }}>
          <ActionButton
            label={asText(resolve(c.label)) || "打开"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={title}
            visible={open}
          >
            {description ? (
              <Text style={{ fontSize: 13, color: theme.mutedTextColor }}>
                {description}
              </Text>
            ) : null}
            {open && c.child ? renderNode(ctx, c.child) : null}
            <ActionButton
              label="关闭"
              onPress={() => setView(ctx, { ...view, open: false })}
              theme={theme}
            />
          </OverlayModal>
        </View>
      );
    },

    AlertDialog: (ctx) => {
      const { component: c, resolve, dispatch } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const title = asText(resolve(c.title)) || asText(resolve(c.label));
      const description = asText(resolve(c.description));
      return (
        <View style={{ width: "100%" }}>
          <ActionButton
            label={asText(resolve(c.label)) || "打开"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={title}
            visible={open}
          >
            {description ? (
              <Text style={{ fontSize: 14, color: theme.mutedTextColor }}>
                {description}
              </Text>
            ) : null}
            {open && c.child ? renderNode(ctx, c.child) : null}
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <ActionButton
                label="取消"
                onPress={() => setView(ctx, { ...view, open: false })}
                theme={theme}
              />
              <ActionButton
                disabled={readOnly}
                label={asText(resolve(c.confirmLabel)) || "确认"}
                onPress={() => {
                  if (!readOnly && c.action) dispatch();
                  setView(ctx, { ...view, open: false });
                }}
                theme={theme}
                variant="primary"
              />
            </View>
          </OverlayModal>
        </View>
      );
    },

    Popover: (ctx) => {
      const { component: c, resolve, children } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const label = asText(resolve(c.label));
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <ActionButton
            label={label || "查看"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "弹出内容"}
            visible={open}
          >
            {open ? children : null}
          </OverlayModal>
        </View>
      );
    },

    Tooltip: (ctx) => {
      const { component: c, resolve, children } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const label = asText(resolve(c.label));
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <ActionButton
            label={label || "提示"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
            variant="ghost"
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "提示"}
            visible={open}
          >
            {open ? children : null}
          </OverlayModal>
        </View>
      );
    },

    HoverCard: (ctx) => {
      const { component: c, resolve, children } = ctx;
      const view = getView(ctx);
      const open = Boolean(view.open);
      const label = asText(resolve(c.label));
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <ActionButton
            label={label || "详情"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
            variant="ghost"
          />
          <OverlayModal
            mode="center"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "详情"}
            visible={open}
          >
            {open ? children : null}
          </OverlayModal>
        </View>
      );
    },

    Select: (ctx) => {
      const { component: c, resolve, setValue, dispatch } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const opts = dedupeOptions(c.options);
      const selected = opts.find((o) => o.value === value);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <View style={{ gap: 6, width: "100%" }}>
          {label ? (
            <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textColor }}>
              {label}
            </Text>
          ) : null}
          <Pressable
            accessibilityLabel={label || "选择"}
            accessibilityRole="button"
            accessibilityState={{ disabled, expanded: open }}
            disabled={disabled}
            onPress={() => setView(ctx, { ...view, open: true })}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              borderColor: theme.borderColor,
              borderRadius: theme.borderRadius,
              borderWidth: 1,
              backgroundColor: theme.surfaceColor,
              minHeight: 42,
              paddingHorizontal: 12,
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                fontSize: 15,
                color: selected ? theme.textColor : theme.mutedTextColor,
              }}
            >
              {asText(resolve(selected?.label)) ||
                asText(resolve(c.placeholder)) ||
                "请选择"}
            </Text>
            <Text style={{ fontSize: 12, color: theme.mutedTextColor }}>▾</Text>
          </Pressable>
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "请选择"}
            visible={open}
          >
            {opts.map((o, i) => {
              const isSelected = o.value === value;
              const off = disabled || Boolean(o.disabled);
              return (
                <Pressable
                  key={`sel-${i}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected, disabled: off }}
                  disabled={off}
                  onPress={() => {
                    setValue(o.value);
                    setView(ctx, { ...view, open: false });
                    if (c.action) dispatch();
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    borderRadius: theme.borderRadius,
                    backgroundColor: isSelected
                      ? withAlpha(theme.primaryColor, 0.12)
                      : "transparent",
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: isSelected ? "600" : "400",
                      color: isSelected ? theme.primaryColor : theme.textColor,
                    }}
                  >
                    {asText(resolve(o.label))}
                  </Text>
                  {isSelected ? (
                    <Text style={{ color: theme.primaryColor, fontSize: 15 }}>✓</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </OverlayModal>
        </View>
      );
    },

    DropdownMenu: (ctx) => {
      const { component: c, resolve, setValue, dispatch } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const opts = dedupeOptions(c.options);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <ActionButton
            disabled={disabled}
            label={label || "菜单"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "菜单"}
            visible={open}
          >
            {opts.map((o, i) => {
              const isSelected = o.value === value;
              const off = disabled || Boolean(o.disabled);
              return (
                <Pressable
                  key={`dm-${i}`}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: isSelected, disabled: off }}
                  disabled={off}
                  onPress={() => {
                    setValue(o.value);
                    setView(ctx, { ...view, open: false });
                    if (c.action) dispatch();
                  }}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    borderRadius: theme.borderRadius,
                    backgroundColor: isSelected
                      ? withAlpha(theme.primaryColor, 0.12)
                      : "transparent",
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      color: isSelected ? theme.primaryColor : theme.textColor,
                      fontWeight: isSelected ? "600" : "400",
                    }}
                  >
                    {asText(resolve(o.label))}
                  </Text>
                  {isSelected ? (
                    <Text style={{ color: theme.primaryColor }}>✓</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </OverlayModal>
        </View>
      );
    },

    ContextMenu: (ctx) => {
      const { component: c, resolve, setValue, dispatch } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const opts = dedupeOptions(c.options);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onLongPress={() => setView(ctx, { ...view, open: true })}
            onPress={() => setView(ctx, { ...view, open: !open })}
            style={{
              borderColor: theme.borderColor,
              borderRadius: theme.borderRadius,
              borderWidth: 1,
              backgroundColor: theme.surfaceColor,
              paddingHorizontal: 14,
              paddingVertical: 9,
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: theme.textColor }}>
              {label || "操作菜单"}
            </Text>
          </Pressable>
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "操作菜单"}
            visible={open}
          >
            {opts.map((o, i) => {
              const isSelected = o.value === value;
              const off = disabled || Boolean(o.disabled);
              return (
                <Pressable
                  key={`cm-${i}`}
                  accessibilityRole="menuitem"
                  disabled={off}
                  onPress={() => {
                    setValue(o.value);
                    setView(ctx, { ...view, open: false });
                    if (c.action) dispatch();
                  }}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    borderRadius: theme.borderRadius,
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Text style={{ fontSize: 15, color: theme.textColor }}>
                    {asText(resolve(o.label))}
                  </Text>
                  {isSelected ? (
                    <Text style={{ color: theme.primaryColor }}>✓</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </OverlayModal>
        </View>
      );
    },

    Menubar: (ctx) => {
      const { component: c, resolve, setValue, dispatch } = ctx;
      const label = asText(resolve(c.label));
      const value = resolve(c.value);
      const opts = dedupeOptions(c.options);
      const view = getView(ctx);
      const open = Boolean(view.open);
      const disabled = readOnly || Boolean(c.disabled) || !isBound(c);
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <ActionButton
            disabled={disabled}
            label={label || "菜单"}
            onPress={() => setView(ctx, { ...view, open: !open })}
            theme={theme}
          />
          <OverlayModal
            mode="sheet"
            onClose={() => setView(ctx, { ...view, open: false })}
            theme={theme}
            title={label || "菜单"}
            visible={open}
          >
            {opts.map((o, i) => {
              const isSelected = o.value === value;
              const off = disabled || Boolean(o.disabled);
              return (
                <Pressable
                  key={`mb-${i}`}
                  accessibilityRole="menuitem"
                  disabled={off}
                  onPress={() => {
                    setValue(o.value);
                    setView(ctx, { ...view, open: false });
                    if (c.action) dispatch();
                  }}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Text style={{ fontSize: 15, color: theme.textColor }}>
                    {asText(resolve(o.label))}
                  </Text>
                  {isSelected ? (
                    <Text style={{ color: theme.primaryColor }}>✓</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </OverlayModal>
        </View>
      );
    },

    Combobox: (ctx) => (
      <ComboboxControl
        ctx={ctx}
        options={dedupeOptions(ctx.component.options)}
        readOnly={readOnly}
        theme={theme}
      />
    ),

    Command: (ctx) => (
      <ComboboxControl
        ctx={ctx}
        options={dedupeOptions(ctx.component.options)}
        readOnly={readOnly}
        theme={theme}
      />
    ),

    Resizable: (ctx) => {
      const view = getView(ctx);
      const size = isFiniteNumber(view.size)
        ? view.size
        : isFiniteNumber(ctx.component.defaultSize)
          ? ctx.component.defaultSize
          : 50;
      return (
        <ResizableControl
          first={ctx.children[0]}
          onResize={(next) => setView(ctx, { ...view, size: next })}
          second={ctx.children[1]}
          size={size}
          theme={theme}
        />
      );
    },

    DataTable: (ctx) => <DataTableControl ctx={ctx} theme={theme} />,

    Grid: (ctx) => {
      const cols = Math.max(
        1,
        Math.min(6, isFiniteNumber(ctx.component.columns) ? Math.floor(ctx.component.columns) : 2),
      );
      const gap = theme.spacing;
      const rows: ReactNode[][] = [];
      for (let i = 0; i < ctx.children.length; i += cols) {
        rows.push(ctx.children.slice(i, i + cols));
      }
      return (
        <View style={{ gap, width: "100%" }}>
          {rows.map((row, rIdx) => (
            <View key={`gr-${rIdx}`} style={{ flexDirection: "row", gap }}>
              {Array.from({ length: cols }, (_, cIdx) => (
                <View key={`gc-${rIdx}-${cIdx}`} style={{ flex: 1, minWidth: 0 }}>
                  {row[cIdx] ?? null}
                </View>
              ))}
            </View>
          ))}
        </View>
      );
    },

    ScrollArea: (ctx) => {
      const maxHeight = isFiniteNumber(ctx.component.height)
        ? ctx.component.height
        : 160;
      return (
        <ScrollView
          nestedScrollEnabled
          contentContainerStyle={{ gap: theme.spacing / 2 }}
          style={{
            maxHeight,
            width: "100%",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.borderColor,
            borderRadius: theme.borderRadius,
            padding: theme.spacing / 2,
          }}
        >
          {ctx.children}
        </ScrollView>
      );
    },

    Spinner: (ctx) => {
      const label = asText(ctx.resolve(ctx.component.label)) || "加载中";
      return (
        <View
          accessibilityLabel={label}
          accessibilityRole="progressbar"
          style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <ActivityIndicator color={theme.primaryColor} size="small" />
          <Text style={{ fontSize: 13, color: theme.mutedTextColor }}>{label}</Text>
        </View>
      );
    },

    Skeleton: (ctx) => {
      const lines = Math.max(
        1,
        isFiniteNumber(ctx.component.lines) ? Math.floor(ctx.component.lines) : 3,
      );
      return (
        <View
          accessibilityLabel="加载中"
          accessibilityState={{ busy: true }}
          style={{ gap: 8, width: "100%" }}
        >
          {Array.from({ length: lines }, (_, i) => (
            <View
              key={`sk-${i}`}
              style={{
                height: 14,
                width: i === lines - 1 && lines > 1 ? "65%" : "100%",
                borderRadius: 6,
                backgroundColor: withAlpha(theme.textColor, 0.1),
              }}
            />
          ))}
        </View>
      );
    },

    Avatar: (ctx) => {
      const name = asText(ctx.resolve(ctx.component.name));
      const url = ctx.resolve(ctx.component.url);
      return (
        <AvatarControl
          name={name}
          size={asText(ctx.component.size || "medium")}
          theme={theme}
          url={typeof url === "string" ? url : undefined}
        />
      );
    },

    Alert: (ctx) => {
      const variant = asText(ctx.component.variant || "info").toLowerCase();
      const title = asText(ctx.resolve(ctx.component.title));
      const body = asText(ctx.resolve(ctx.component.text));
      const fg =
        variant === "error" || variant === "danger"
          ? theme.dangerColor
          : variant === "warning"
            ? "#d97706"
            : variant === "success"
              ? "#16a34a"
              : theme.primaryColor;
      return (
        <View
          accessibilityRole="alert"
          style={{
            backgroundColor: withAlpha(fg, 0.1),
            borderColor: withAlpha(fg, 0.35),
            borderWidth: 1,
            borderRadius: theme.borderRadius,
            padding: 12,
            gap: 4,
            width: "100%",
          }}
        >
          {title ? (
            <Text style={{ fontSize: 14, fontWeight: "600", color: fg }}>
              {title}
            </Text>
          ) : null}
          <Text style={{ fontSize: 13, color: theme.textColor, lineHeight: 19 }}>
            {body}
          </Text>
        </View>
      );
    },

    Toast: (ctx) => {
      const view = getView(ctx);
      const open = view.open ?? ctx.component.defaultOpen ?? true;
      const variant = asText(ctx.component.variant || "info").toLowerCase();
      const title = asText(ctx.resolve(ctx.component.title));
      const description = asText(ctx.resolve(ctx.component.description));
      const fg =
        variant === "error" || variant === "danger"
          ? theme.dangerColor
          : variant === "warning"
            ? "#d97706"
            : variant === "success"
              ? "#16a34a"
              : theme.primaryColor;
      if (!open) {
        return (
          <ActionButton
            label="显示通知"
            onPress={() => setView(ctx, { ...view, open: true })}
            theme={theme}
          />
        );
      }
      return (
        <View
          accessibilityRole="alert"
          style={{
            backgroundColor: withAlpha(fg, 0.1),
            borderColor: withAlpha(fg, 0.35),
            borderWidth: 1,
            borderRadius: theme.borderRadius,
            padding: 12,
            gap: 6,
            width: "100%",
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            {title ? (
              <Text style={{ fontSize: 14, fontWeight: "600", color: fg }}>
                {title}
              </Text>
            ) : null}
            {description ? (
              <Text style={{ fontSize: 13, color: theme.textColor }}>
                {description}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityLabel="关闭通知"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setView(ctx, { ...view, open: false })}
          >
            <Text style={{ fontSize: 18, color: theme.mutedTextColor }}>×</Text>
          </Pressable>
        </View>
      );
    },

    Icon: (ctx) => {
      const name = ctx.resolve(ctx.component.name);
      const glyphMap: Record<string, string> = {
        person: "👤",
        check: "✓",
        close: "✕",
        add: "+",
        mail: "✉",
        search: "🔍",
        info: "ℹ",
        warning: "⚠",
      };
      const glyph = typeof name === "string" ? glyphMap[name] ?? "•" : "•";
      return (
        <Text
          accessibilityLabel={
            ctx.component.accessibility?.label
              ? asText(ctx.resolve(ctx.component.accessibility.label))
              : undefined
          }
          style={{ fontSize: 16, color: theme.textColor }}
        >
          {glyph}
        </Text>
      );
    },

    Spacer: (ctx) => {
      const axis = ctx.component.axis ?? "vertical";
      const size =
        ctx.component.size === "small"
          ? 8
          : ctx.component.size === "large"
            ? 24
            : 16;
      return (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={axis === "horizontal" ? { width: size } : { height: size }}
        />
      );
    },

    Divider: (ctx) => {
      const vertical = ctx.component.axis === "vertical";
      return (
        <View
          accessibilityRole="none"
          style={
            vertical
              ? {
                  width: StyleSheet.hairlineWidth,
                  alignSelf: "stretch",
                  backgroundColor: theme.borderColor,
                }
              : {
                  height: StyleSheet.hairlineWidth,
                  width: "100%",
                  backgroundColor: theme.borderColor,
                }
          }
        />
      );
    },
  };
}
