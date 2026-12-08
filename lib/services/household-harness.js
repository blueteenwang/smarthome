const { createHouseholdAgentContext } = require('./household-agent-context');
const { createHouseholdObservationPlan } = require('./household-observation-plan');
const { createHouseholdPlanHandoff } = require('./household-plan-handoff');
const { createHouseholdKnowledge } = require('./household-knowledge');
const { createHouseholdCareCycle } = require('./household-care-cycle');
const { createHouseholdSituation } = require('./household-situation');
const { createHouseholdHistory } = require('./household-history');
const { createHouseholdGoalPlanner } = require('./household-goal-planner');
const { createHouseholdSituationEvents } = require('./household-situation-events');

// Composition only. Facts, grants, memory and execution remain with their owners.
function createHouseholdHarness({ readIdentity, readPreferences, readSystem,
  readModelSettings, recordUsage, definitions, runtime, Care, knowledgeStore, getHousehold, careCycleStore, getLayout, getUsers, resolveEventRooms, AutomationEngine, resolveSpace, sourceReady, retentionDays }) {
  const Knowledge = knowledgeStore && getHousehold ? createHouseholdKnowledge({store: knowledgeStore, getHousehold}) : null;
  const resolveMember = (id, options) => Care?.resolveHistoryMember?.(id, options);
  const Situation = Knowledge ? createHouseholdSituation({store:knowledgeStore,getHousehold,resolveMember,isMemberAllowed:(id,options)=>resolveMember(id,options)?.consentGranted===true}) : null;
  const History = Knowledge ? createHouseholdHistory({store:knowledgeStore,getHousehold,resolveMember,retentionDays}) : null;
  const GoalPlanner = Knowledge ? createHouseholdGoalPlanner({store:knowledgeStore,getHousehold,definitions,runtime,AutomationEngine}) : null;
  const handoff = createHouseholdPlanHandoff({ definitions, runtime, Care });
  const cycles = careCycleStore ? createHouseholdCareCycle({store:careCycleStore,handoff,getHousehold,getLayout,getUsers,runtime,definitions,resolveEventRooms}) : null;
  return {
    AgentContext: createHouseholdAgentContext({ readIdentity, readPreferences, readSystem, ...(Knowledge ? {readKnowledge: request => {Knowledge.inspect(request);Situation.inspect(request);return Knowledge.inspect(request);}} : {}) }),
    History, GoalPlanner,
    SituationEvents: Situation && getLayout && resolveSpace && getUsers ? createHouseholdSituationEvents({Situation,getLayout,resolveSpace,getUsers,sourceReady}) : null,
    ObservationPlan: createHouseholdObservationPlan({ readModelSettings, recordUsage }),
    PlanHandoff: cycles || handoff,
    CareCycles: cycles,
  };
}
module.exports = { createHouseholdHarness };
