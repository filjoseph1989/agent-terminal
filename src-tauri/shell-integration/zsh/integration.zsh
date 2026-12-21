# Agent Terminal shell integration. Tells the app, through escape sequences:
#   OSC 133;A / 133;C / 133;D;<exit>  prompt shown / command started / command finished
#   OSC 7;file://<host><path>          current folder
#   OSC 6973;commands;<names>          everything the shell can run (for the router)

builtin unset AGENT_TERMINAL_USER_ZDOTDIR AGENT_TERMINAL_INTEGRATION_DIR
[[ -o interactive ]] || builtin return 0
(( ${+__at_loaded} )) && builtin return 0
typeset -g __at_loaded=1 __at_running=0 __at_commands_key=

__at_osc() {
  builtin printf '\e]%s\a' "$1"
}

__at_report_cwd() {
  emulate -L zsh
  local LC_ALL=C out= c hex i
  for (( i = 1; i <= $#PWD; i++ )); do
    c=$PWD[i]
    if [[ $c == [[:alnum:]/._~-] ]]; then
      out+=$c
    else
      builtin printf -v hex '%%%02X' "'$c"
      out+=$hex
    fi
  done
  __at_osc "7;file://${HOST}${out}"
}

# Sent again only when PATH, aliases or functions may have changed.
__at_report_commands() {
  emulate -L zsh
  local key="$PATH|${#aliases}|${#functions}"
  [[ $key == $__at_commands_key ]] && return
  __at_commands_key=$key
  local -a names
  names=(${(k)aliases} ${(k)functions:#_*} ${(k)builtins} ${(k)reswords} ${(k)commands})
  __at_osc "6973;commands;${(j: :)${(u)names}}"
}

__at_precmd_first() {
  local ret=$?
  if (( __at_running )); then
    __at_osc "133;D;$ret"
    __at_running=0
  fi
  __at_report_cwd
  __at_report_commands
}

# Runs after the user's own precmd hooks so their theme can't bring back a full prompt:
# the app draws its own prompt line, this one only marks commands in the scrollback.
__at_precmd_last() {
  PROMPT='%F{8}❯%f '
  RPROMPT=
  __at_osc "133;A"
}

__at_preexec() {
  __at_running=1
  __at_osc "133;C"
}

precmd_functions=(__at_precmd_first ${precmd_functions:#__at_*} __at_precmd_last)
preexec_functions=(${preexec_functions:#__at_*} __at_preexec)
