"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { LucideIcon } from "lucide-react";

interface Tab {
  title: string;
  icon: LucideIcon;
  type?: never;
}

interface Separator {
  type: "separator";
  title?: never;
  icon?: never;
}

type TabItem = Tab | Separator;

interface ExpandableTabsProps {
  tabs: TabItem[];
  className?: string;
  activeColor?: string;
  onChange?: (index: number | null) => void;
  selectedIndex?: number | null;
}

export function ExpandableTabs({
  tabs,
  className,
  activeColor = "text-primary",
  onChange,
  selectedIndex,
}: ExpandableTabsProps) {
  const [uncontrolledSelected, setUncontrolledSelected] = React.useState<number | null>(selectedIndex ?? null);
  const isControlled = selectedIndex !== undefined;
  const selected = isControlled ? selectedIndex : uncontrolledSelected;

  const outsideClickRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (outsideClickRef.current && !outsideClickRef.current.contains(event.target as Node)) {
        if (!isControlled) {
          setUncontrolledSelected(null);
          onChange?.(null);
        }
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isControlled, onChange]);

  const handleSelect = (index: number) => {
    if (!isControlled) {
      setUncontrolledSelected(index);
    }
    onChange?.(index);
  };

  return (
    <div
      ref={outsideClickRef}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-2xl border bg-background p-1 shadow-sm",
        className
      )}
    >
      {tabs.map((tab, index) => {
        if (tab.type === "separator") {
          return <div key={`separator-${index}`} className="mx-1 h-[24px] w-[1.2px] bg-border" aria-hidden="true" />;
        }

        const Icon = tab.icon;
        const isSelected = selected === index;
        return (
          <button
            key={tab.title}
            type="button"
            onClick={() => handleSelect(index)}
            className={cn(
              "relative flex items-center rounded-xl py-2 text-sm font-medium transition-all duration-300",
              isSelected
                ? cn("bg-muted gap-2 px-4", activeColor)
                : "gap-0 px-2 text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Icon size={20} />
            <span
              className={cn(
                "overflow-hidden whitespace-nowrap transition-all duration-300",
                isSelected ? "max-w-[120px] opacity-100" : "max-w-0 opacity-0"
              )}
            >
              {tab.title}
            </span>
          </button>
        );
      })}
    </div>
  );
}
