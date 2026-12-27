/** Active techs always get a Dispatch column. An archived tech stays only when that day still has their jobs. */
export function techShowsOnDispatch(
  tech: { id: string; active: boolean },
  dayJobs: Array<{ techId: string | null }>,
) {
  return tech.active || dayJobs.some((job) => job.techId === tech.id)
}

/** Archived techs stay in the assign list only when the job is already theirs. */
export function techAssignable(
  tech: { id: string; active: boolean },
  assignedTechId: string | null,
) {
  return tech.active || tech.id === assignedTechId
}
