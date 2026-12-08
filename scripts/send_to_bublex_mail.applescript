-- Send the selected mail(s) of Apple Mail or Outlook to Bublex as notes.
-- Use it from Script Editor, a Shortcuts "Run AppleScript" action, or save it as an
-- Automator Quick Action / Mail rule. It calls scripts/send_to_bublex.sh on this Mac only.
-- Set BUBLEX_SCRIPT to the path of send_to_bublex.sh in your Bublex folder.
property BUBLEX_SCRIPT : "~/GitHub/bublex/scripts/send_to_bublex.sh"
property ACCOUNT_NAME : "" -- optional: exact Bublex account name; empty = default account

on run
	set tmp to (do shell script "mktemp -d /tmp/bublex-mail.XXXXXX")
	set sentCount to 0
	set app_ to ""
	tell application "System Events"
		if exists process "Microsoft Outlook" and frontmost of process "Microsoft Outlook" then set app_ to "outlook"
		if app_ is "" and exists process "Mail" then set app_ to "mail"
	end tell
	if app_ is "mail" then
		tell application "Mail"
			set picked to selection
			repeat with m in picked
				set f to tmp & "/mail-" & sentCount & ".eml"
				set src to source of m
				my writeFile(f, src)
				set sentCount to sentCount + 1
			end repeat
		end tell
	else if app_ is "outlook" then
		tell application "Microsoft Outlook"
			set picked to selected objects
			repeat with m in picked
				set f to tmp & "/mail-" & sentCount & ".eml"
				set src to (get source of m)
				my writeFile(f, src)
				set sentCount to sentCount + 1
			end repeat
		end tell
	else
		display notification "Open Apple Mail or Outlook and select a mail." with title "Send to Bublex"
		return
	end if
	set acct to ""
	if ACCOUNT_NAME is not "" then set acct to " --account " & quoted form of ACCOUNT_NAME
	set results to {}
	repeat with i from 0 to (sentCount - 1)
		try
			set link to do shell script (quoted form of (my expand(BUBLEX_SCRIPT))) & " --quiet" & acct & " " & quoted form of (tmp & "/mail-" & i & ".eml")
			set end of results to link
		on error errMsg
			display notification errMsg with title "Send to Bublex failed"
		end try
	end repeat
	do shell script "rm -rf " & quoted form of tmp
	if (count of results) > 0 then
		display notification ((count of results) as string) & " note(s) created" with title "Send to Bublex"
		open location (item 1 of results)
	end if
end run

on expand(p)
	return do shell script "echo " & p
end expand

on writeFile(f, txt)
	set fh to open for access POSIX file f with write permission
	set eof of fh to 0
	write txt to fh as «class utf8»
	close access fh
end writeFile
