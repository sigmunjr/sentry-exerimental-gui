const defaultActionMap = [
  {
    key: "r",
    command: "interception_panel.action.select_mode.interceptor",
    when: "interception_panel.active"
  },
  {
    key: "t",
    command: "interception_panel.action.select_mode.target",
    when: "interception_panel.active"
  },
  {
    key: "l",
    command: "target_selection_panel.action.select_mode.target",
    when: "target_selection_panel.active"
  },
  {
    key: "h",
    command: "target_selection_panel.action.select_mode.hostile",
    when: "target_selection_panel.active"
  },
  {
    key: "n",
    command: "target_selection_panel.action.select_mode.nonhostile",
    when: "target_selection_panel.active"
  }
];

export default defaultActionMap;
