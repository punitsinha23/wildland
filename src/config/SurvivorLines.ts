/** Short things the survivor says, shown as a subtitle. One is picked at random each time. */
export const SurvivorLines = {
    night: ['Here they come…', 'Sun\'s gone. Stay sharp.', 'Just make it to morning.'],
    dawn: ['Daylight… still breathing.', 'Made it. Time to stock up.', 'One more night behind me.'],
    hurt: ['I need to patch this up…', 'I can\'t take much more of this.', 'That one went deep…'],
    outside: ['Stay close to the car.', 'Keep it quiet out here…', 'In and out. Quick.'],
};
export type SurvivorMoment = keyof typeof SurvivorLines;
/** Least time (s) between two lines about the same moment. */
export const LINE_COOLDOWN = 60;
