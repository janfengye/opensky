// The source order is deliberately different from the display order.
// Only the main screen has an ID in the capture list.
function twoScreens(main) {
  const { bounds } = main;
  const second = {
    ...main,
    id: main.id === 42 ? 43 : 42,
    label: "Video editor",
    bounds: { ...bounds, x: bounds.x + bounds.width },
  };
  return {
    displays: [main, second],
    sources: [
      { id: "screen:0:0", name: "Screen 1", display_id: "" },
      { id: "screen:1:0", name: "Screen 2", display_id: String(main.id) },
    ],
  };
}

module.exports = { twoScreens };
