import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { dashboardMetrics } from '../src/server/dashboard-metrics.js';

const databases: DatabaseSync[]=[];
afterEach(()=>{for(const db of databases.splice(0))db.close();});
function fixture(){
  const db=new DatabaseSync(':memory:');databases.push(db);
  db.exec(`CREATE TABLE leads(source TEXT,city TEXT,phone TEXT,discovered_at TEXT,score INTEGER,status TEXT);
    CREATE TABLE captured_ads(source TEXT,city TEXT,phone TEXT,saved_at TEXT);
    CREATE TABLE projects(status TEXT);
    CREATE TABLE runs(status TEXT,history_batch TEXT DEFAULT '');
    CREATE TABLE captured_ads_runs(status TEXT,history_batch TEXT DEFAULT '');`);
  return db;
}
it('returns complete zero-valued reports and fourteen calendar days for an empty bank',()=>{
  const result=dashboardMetrics(fixture(),new Date('2026-11-01T21:00:00Z'));
  expect(result.stats).toEqual({totalLeads:0,todayLeads:0,activeProjects:0,runningJobs:0,uniquePhones:0,averageScore:0});
  expect(result.insights).toMatchObject({withPhone:0,withoutPhone:0,repeatedPhones:0,weekCurrent:0,weekPrevious:0,timeZone:'Asia/Tehran'});
  expect(result.dailyCounts).toHaveLength(7);expect(result.insights?.recentDays).toHaveLength(14);
  expect(result.dailyCounts.at(-1)?.day).toBe('2026-11-02');
});
it('groups records around Tehran midnight and compares non-overlapping seven-day windows',()=>{
  const db=fixture();const insert=db.prepare('INSERT INTO leads VALUES (?,?,?,?,50,?)');
  for(const timestamp of ['2026-11-01T20:29:59Z','2026-11-01T20:30:00Z','2026-10-25T12:00:00Z','2026-10-19T12:00:00Z'])insert.run('balad','تهران','02112345678',timestamp,'new');
  const result=dashboardMetrics(db,new Date('2026-11-01T21:00:00Z'));
  expect(result.stats.todayLeads).toBe(1);
  expect(result.insights).toMatchObject({weekCurrent:2,weekPrevious:1});
  expect(result.insights?.recentDays[0]?.day).toBe('2026-10-20');
  expect(result.dailyCounts.reduce((sum,day)=>sum+day.count,0)).toBe(2);
});
it('counts unique contacts across banks without treating blank phones as contacts and reports city totals',()=>{
  const db=fixture();
  db.exec(`INSERT INTO leads VALUES ('balad',' تهران ','02112345678','2026-11-01T12:00:00Z',80,'qualified'),('neshan','قزوین',' ','2026-11-01T12:00:00Z',60,'new');
    INSERT INTO captured_ads VALUES ('divar','تهران','02112345678','2026-11-01T12:00:00Z'),('sheypoor','قزوین',NULL,'2026-11-01T12:00:00Z'),('divar','','09123456789','2026-11-01T12:00:00Z');`);
  const result=dashboardMetrics(db,new Date('2026-11-01T12:00:00Z'));
  expect(result.stats).toMatchObject({totalLeads:5,uniquePhones:2,averageScore:70});
  expect(result.insights).toMatchObject({publicLeads:2,capturedAds:3,withPhone:3,withoutPhone:2,repeatedPhones:1});
  expect(result.insights?.cities).toEqual(expect.arrayContaining([{city:'تهران',count:2},{city:'قزوین',count:2}]));
  expect(result.insights?.leadStatuses).toContainEqual({status:'qualified',count:1});
  expect(result.sourceCounts.reduce((sum,source)=>sum+source.count,0)).toBe(5);
});
it('includes extension queues in active counts and excludes archived run history',()=>{
  const db=fixture();db.exec(`INSERT INTO runs VALUES ('running',''),('completed',''),('failed','archived');
    INSERT INTO captured_ads_runs VALUES ('queued',''),('paused',''),('failed','');
    INSERT INTO projects VALUES ('ready'),('paused');`);
  const result=dashboardMetrics(db);
  expect(result.stats).toMatchObject({runningJobs:2,activeProjects:1});
  expect(result.insights?.publicRuns).not.toContainEqual({status:'failed',count:1});
  expect(result.insights?.captureRuns).toContainEqual({status:'paused',count:1});
});
