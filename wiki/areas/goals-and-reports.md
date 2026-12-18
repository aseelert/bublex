# Goals and reports

- **Goals**: yearly goals; notes and completed activities are matched to goals, the user reviews each match, then exports the year. [goals.py](../../backend/app/api/goals.py), [goal.py](../../backend/app/models/goal.py), [goals.py](../../backend/app/services/goals.py), [goal_matching.py](../../backend/app/services/goal_matching.py), [goal_review.py](../../backend/app/services/goal_review.py). Behind the `goals` and `goal_matching` flags.
- **Manager report** and **week in review**: [manager_report.py](../../backend/app/api/manager_report.py), [manager_report_service.py](../../backend/app/services/manager_report_service.py), [report_period.py](../../backend/app/services/report_period.py), [report_formatter.py](../../backend/app/services/report_formatter.py), [week_review.py](../../backend/app/api/week_review.py).
- **Statistics**: [statistics.py](../../backend/app/api/statistics.py), [statistics_insights.py](../../backend/app/services/statistics_insights.py), [product_heatmap.py](../../backend/app/api/product_heatmap.py).
- **Saved views** and **user preferences**: [saved_views.py](../../backend/app/api/saved_views.py), [user_preferences.py](../../backend/app/api/user_preferences.py).

Reads from [Notes](notes-and-search.md), [Activities](activities-and-opportunities.md) and [Accounts](accounts-and-people.md); AI parts use [AI and the agent](ai-and-agent.md).

## Sources
- backend/app/api/goals.py
- backend/app/models/goal.py
- backend/app/services/goals.py
- backend/app/services/goal_matching.py
- backend/app/services/goal_review.py
- backend/app/api/manager_report.py
- backend/app/services/manager_report_service.py
- backend/app/services/report_period.py
- backend/app/services/report_formatter.py
- backend/app/api/week_review.py
- backend/app/api/statistics.py
- backend/app/services/statistics_insights.py
- backend/app/api/product_heatmap.py
- backend/app/api/saved_views.py
- backend/app/api/user_preferences.py
