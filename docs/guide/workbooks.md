# Workbooks

A workbook keeps up to 50 saved reports together. Each tab runs one report with your own data access. Switching tabs resets the temporary filters on the report you leave.

1. In **Home**, open the folder that should contain the workbook. Choose **New workbook**, name it and choose **Create**.
2. Find a saved report in Home or its current folder. Choose **Move**, select the workbook and review who gains access. The report moves into the workbook. Dashboards using it still point to the same report.
3. Open the workbook. Choose a tab or use the left and right arrow keys. Home and End jump to the first and last tabs. Editors can move a tab earlier or later.

## Sharing and moving

Workbooks follow folder permissions. Sharing one gives access to its current and future reports. Sharing a report alone does not share the workbook. A move keeps existing grants by default. To adopt the new parent's permissions, review the access warning and choose **Use the folder’s access**.

Moving a report requires full access to it and edit access to its destination. To remove a tab without losing the report, use **Move** in the report list below the tabs. Empty the workbook before deleting it. Workbooks cannot contain dashboards or other folders.

## Duplicate a workbook or report

Choose **Duplicate workbook** to copy the workbook and its reports in tab order. For one report, select its tab and choose **Duplicate report**, or choose **Duplicate** on the Saved reports page. Enter a name and choose **Duplicate**. Open the confirmation link to see the copy.

Copies start private in Home. Existing dashboards keep using the originals. Sharing and alert rules stay with the originals too. You can move or share the new copy separately.

You need permission to create content and read the source. Copying a Semantic SQL report or a workbook containing one requires Developer or Admin access. Leave **View as** before copying.

## Add a tab to a dashboard

Select a tab, choose **Add to dashboard**, pick a dashboard you can edit, then choose **Add to draft**. The draft uses the original saved report. Temporary selections on the tab stay in the workbook. Follow the link and choose **Edit** to review the draft before you [publish](dashboards#publish-and-restore) when ready.

Dashboard viewers also need permission to read the report. Otherwise they see a sharing notice in place of the result.
