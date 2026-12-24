"use client";

import { useActionState } from "react";
import { saveBirthdayAction } from "@/lib/birthday-actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

const months = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm";

export function BirthdayForm({ birthday }: { birthday: { month: number; day: number } | null }) {
  const [state, action, pending] = useActionState(saveBirthdayAction, {});
  return (
    <form action={action} className="flex flex-col gap-3 border-t pt-4">
      <div>
        <h2 className="font-medium">Your birthday</h2>
        <p className="text-sm text-muted-foreground">
          Optional. Only the month and day are needed. Purchased birthday gifts
          automatically clear the day after your birthday. Purchased Christmas
          gifts clear on December 25. Unpurchased gifts stay on your list.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="birthday-month">Month</Label>
          <select id="birthday-month" name="month" className={selectClass} defaultValue={birthday?.month ?? ""}>
            <option value="">Not set</option>
            {months.map((month, i) => <option key={month} value={i + 1}>{month}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="birthday-day">Day</Label>
          <select id="birthday-day" name="day" className={selectClass} defaultValue={birthday?.day ?? ""}>
            <option value="">Not set</option>
            {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>
        </div>
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Saving…" : "Save birthday"}
      </Button>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.saved && <p role="status" className="text-sm">Birthday saved.</p>}
    </form>
  );
}
