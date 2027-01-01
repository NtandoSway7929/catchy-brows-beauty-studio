export const businessProfile = {
  name: "Catchy Brows Beauty Studio",
  serviceAreas: ["Matsulu", "Barberton"],
  operatingHours: {
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    opens: "07:00",
    closes: "17:00",
    closedDay: "Sunday",
    label: "Monday to Saturday, 07:00–17:00. Sunday closed.",
  },
  minimumBookingNoticeHours: 24,
} as const;
