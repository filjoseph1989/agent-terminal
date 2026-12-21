# Agent Terminal: load the user's .zprofile (see .zshenv).
__at_zdotdir=$ZDOTDIR
ZDOTDIR=$AGENT_TERMINAL_USER_ZDOTDIR
[[ -r $ZDOTDIR/.zprofile ]] && builtin source "$ZDOTDIR/.zprofile"
ZDOTDIR=$__at_zdotdir
builtin unset __at_zdotdir
