-- When a staff user acknowledged the intent box's first-use notice: that what
-- they type goes to TypeSafe (United States) and Grunden (Sweden). Null until
-- they do; nothing is sent to either vendor for that user before then.
alter table users add column intent_notice_acknowledged_at text;
