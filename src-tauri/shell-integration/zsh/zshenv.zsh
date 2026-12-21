# Agent Terminal: the app points ZDOTDIR here so zsh reads these files instead of the
# user's. Each one loads the user's real file, so their setup works exactly as normal.
__at_zdotdir=$ZDOTDIR
ZDOTDIR=${AGENT_TERMINAL_USER_ZDOTDIR:-$HOME}
[[ -r $ZDOTDIR/.zshenv ]] && builtin source "$ZDOTDIR/.zshenv"
# The user's .zshenv may move ZDOTDIR; remember where their other files are.
AGENT_TERMINAL_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__at_zdotdir
builtin unset __at_zdotdir
