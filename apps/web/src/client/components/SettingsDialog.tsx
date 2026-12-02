import { SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "cn";
import { type Mode, accentPresets, resetSettings, updateSettings, useSettings } from "@/lib/settings";

export function SettingsDialog() {
  const { mode, accent, radius } = useSettings();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Settings"><SettingsIcon /></Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Appearance preferences, saved in this browser.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-5">
          <div className="grid gap-2">
            <Label>Theme</Label>
            <ToggleGroup
              type="single" variant="outline" value={mode}
              onValueChange={(v) => v && updateSettings({ mode: v as Mode })}
            >
              <ToggleGroupItem value="light">Light</ToggleGroupItem>
              <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
              <ToggleGroupItem value="system">System</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="grid gap-2">
            <Label>Accent color</Label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button" title="Default" aria-label="Default accent" aria-pressed={accent === null}
                onClick={() => updateSettings({ accent: null })}
                className={cn("size-7 rounded-full border bg-primary ring-offset-2 ring-offset-background", accent === null && "ring-2 ring-ring")}
              />
              {accentPresets.map((p) => (
                <button
                  key={p.value} type="button" title={p.name} aria-label={p.name} aria-pressed={accent === p.value}
                  onClick={() => updateSettings({ accent: p.value })}
                  style={{ backgroundColor: p.value }}
                  className={cn("size-7 rounded-full border ring-offset-2 ring-offset-background", accent === p.value && "ring-2 ring-ring")}
                />
              ))}
              <Label className="ml-2 gap-2 text-xs text-muted-foreground">
                Custom
                <input
                  type="color" value={accent ?? "#2563eb"}
                  onChange={(e) => updateSettings({ accent: e.target.value })}
                  className="size-7 cursor-pointer rounded border bg-transparent p-0"
                />
              </Label>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="radius">Corner radius <span className="text-muted-foreground">({radius.toFixed(2)} rem)</span></Label>
            <input
              id="radius" type="range" min={0} max={1.5} step={0.125} value={radius}
              onChange={(e) => updateSettings({ radius: Number(e.target.value) })}
              className="w-full accent-primary"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={resetSettings}>Reset to defaults</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
