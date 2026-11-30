import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

type Tracker = { id: string; name: string; emoji: string | null; unit: string | null; goal_value: number | null };
type Day = { date: string; weight: number | null; steps: number | null; went_to_gym: boolean | null };
type Entry = { date: string; value: number; tracker_id: string; trackers: Tracker };
const kgToLb=2.2046226218;

export function toHabitEntries(days: Day[], goals: Tracker[]): Entry[] {
  const types=["weight","steps","gym"] as const;
  return days.flatMap(day => types.flatMap(name => {
    const matching=goals.filter(g=>g.name.toLowerCase()===name);
    const goal=matching.length===1 ? matching[0] : undefined;
    const unit=name==="weight" ? (/^lbs?$/i.test(goal?.unit??"") ? "lb" : "kg")
      : name==="steps" ? "steps" : null;
    const value=name==="weight" ? (typeof day.weight==="number" && day.weight>0 ? day.weight*(unit==="lb"?kgToLb:1) : null)
      : name==="steps" ? (Number.isSafeInteger(day.steps) && day.steps!>=0 ? day.steps : null)
      : (day.went_to_gym===true?1:null);
    if (value===null || !Number.isFinite(value)) return [];
    const id=goal?.id??name;
    return [{date:day.date,value,tracker_id:id,
      trackers:{id,name,emoji:goal?.emoji??null,unit,goal_value:matching.length===1 && (name!=="weight" || /^(kg|lbs?)$/i.test(goal?.unit??"")) ? goal?.goal_value??null : null}}];
  }));
}

export async function readCoachHabits(db: SupabaseClient, owner: string, from: string, to: string) {
  const [days,goals]=await Promise.all([
    db.from("check_ins").select("date, weight, steps, went_to_gym")
      .eq("user_id",owner).gte("date",from).lte("date",to).order("date",{ascending:false}),
    db.from("trackers").select("id, name, emoji, unit, goal_value")
      .eq("user_id",owner).eq("is_default",true),
  ]);
  if(days.error) return {data:[] as Entry[],unavailable:true};
  return {data:toHabitEntries(days.data??[],goals.error?[]:goals.data??[]),unavailable:false};
}
