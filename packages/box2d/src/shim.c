// A flat, number-only interface over Box2D's C API, for JavaScript.
//
// JavaScript names a body by its slot: a small number that it picks itself and keeps for the life
// of the body. After a step it finds the results in two arrays in memory, so it needs no call per
// body: `BodyState`, indexed by slot, and `ContactEvent`. index.ts describes both layouts.

#include "box2d/box2d.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define EXPORT( name ) __attribute__( ( export_name( #name ) ) ) name

// ---------------------------------------------------------------------------------------------
// Parts of the C library that Box2D links but has no use for here. Its log messages would need the
// whole of printf, and its profiler a clock from JavaScript.

int vsnprintf( char* buffer, size_t size, const char* format, va_list arguments )
{
	(void)format;
	(void)arguments;
	if ( size > 0 )
	{
		buffer[0] = 0;
	}
	return 0;
}

// What the compiler makes of a call to printf that has no floating-point arguments.
int iprintf( const char* format, ... )
{
	(void)format;
	return 0;
}

double emscripten_get_now( void )
{
	return 0.0;
}

// ---------------------------------------------------------------------------------------------
// Memory

// Box2D does not check for a failed allocation. Stopping here beats writing to address 0.
static void* checked( void* memory )
{
	if ( memory == NULL )
	{
		__builtin_trap();
	}
	return memory;
}

static void* allocate( size_t size, int alignment )
{
	return checked( aligned_alloc( (size_t)alignment, size ) );
}

static void release( void* memory, size_t size )
{
	(void)size;
	free( memory );
}

// Returns `array` with room for at least `count` elements. The new elements are zero.
static void* reserve( void* array, int* capacity, int count, size_t elementSize )
{
	if ( count <= *capacity )
	{
		return array;
	}

	int newCapacity = b2MaxInt( count, b2MaxInt( 16, 2 * *capacity ) );
	char* memory = checked( realloc( array, newCapacity * elementSize ) );
	memset( memory + *capacity * elementSize, 0, ( newCapacity - *capacity ) * elementSize );
	*capacity = newCapacity;
	return memory;
}

// ---------------------------------------------------------------------------------------------
// Hash table from four integers to an index. Open addressing with linear probing.

typedef struct Key
{
	int32_t a, b, c, d;
} Key;

typedef struct Entry
{
	Key key;
	// The index plus one, so that 0 means empty.
	int value;
} Entry;

typedef struct Table
{
	Entry* entries;
	int capacity;
	int count;
} Table;

static uint32_t hashKey( Key key )
{
	uint32_t hash = (uint32_t)key.a * 0x9E3779B1u;
	hash = ( hash ^ ( hash >> 15 ) ^ (uint32_t)key.b ) * 0x85EBCA77u;
	hash = ( hash ^ ( hash >> 13 ) ^ (uint32_t)key.c ) * 0xC2B2AE3Du;
	hash = ( hash ^ ( hash >> 16 ) ^ (uint32_t)key.d ) * 0x27D4EB2Fu;
	return hash ^ ( hash >> 15 );
}

// The entry that holds the key, or the empty one where it belongs.
static Entry* findEntry( const Table* table, Key key )
{
	uint32_t mask = (uint32_t)table->capacity - 1;
	uint32_t i = hashKey( key ) & mask;
	while ( table->entries[i].value != 0 && memcmp( &table->entries[i].key, &key, sizeof( Key ) ) != 0 )
	{
		i = ( i + 1 ) & mask;
	}
	return table->entries + i;
}

static int lookUp( const Table* table, Key key )
{
	return table->capacity == 0 ? -1 : findEntry( table, key )->value - 1;
}

static void insert( Table* table, Key key, int index )
{
	if ( 2 * ( table->count + 1 ) > table->capacity )
	{
		Table larger = { .capacity = b2MaxInt( 32, 2 * table->capacity ), .count = table->count };
		larger.entries = checked( calloc( larger.capacity, sizeof( Entry ) ) );
		for ( int i = 0; i < table->capacity; ++i )
		{
			if ( table->entries[i].value != 0 )
			{
				*findEntry( &larger, table->entries[i].key ) = table->entries[i];
			}
		}
		free( table->entries );
		*table = larger;
	}

	*findEntry( table, key ) = (Entry){ key, index + 1 };
	table->count += 1;
}

static void erase( Table* table, Key key )
{
	uint32_t mask = (uint32_t)table->capacity - 1;
	uint32_t hole = (uint32_t)( findEntry( table, key ) - table->entries );

	// Move later entries back into the hole when a search for them would start at or before it.
	for ( uint32_t i = ( hole + 1 ) & mask; table->entries[i].value != 0; i = ( i + 1 ) & mask )
	{
		uint32_t home = hashKey( table->entries[i].key ) & mask;
		if ( ( ( i - home ) & mask ) >= ( ( i - hole ) & mask ) )
		{
			table->entries[hole] = table->entries[i];
			hole = i;
		}
	}

	table->entries[hole] = (Entry){ 0 };
	table->count -= 1;
}

// ---------------------------------------------------------------------------------------------
// Worlds

typedef struct BodyState
{
	float x, y, rotation;
	// The same before the last step, for drawing between two steps.
	float previousX, previousY, previousRotation;
	float velocityX, velocityY, angularVelocity;
} BodyState;

typedef struct ContactEvent
{
	int32_t slotA, shapeA, slotB, shapeB;
	int32_t flags;
	// Unit vector from body A to body B. Zero for sensors and when the contact ends.
	float normalX, normalY;
} ContactEvent;

enum
{
	contactBegan = 1,
	contactIsSensor = 2,
};

// Two shapes that touch. Several Box2D contacts can join the same two: a chain is many segments
// for Box2D, and two sensors each report the other.
typedef struct Pair
{
	// Slot and shape index of A, then of B. A has the lower slot.
	Key key;
	int count;
	b2Vec2 normal;
	bool isSensor;
	// What JavaScript was told last.
	bool reported;
	// Waits in `changedPairs`.
	bool changed;
} Pair;

typedef struct World
{
	b2WorldId id;

	// Indexed by slot. Null ids mark free slots.
	b2BodyId* bodies;
	BodyState* states;
	int bodyCapacity;
	int stateCapacity;

	// Slots of the bodies that moved in the last step.
	int* moved;
	int movedCount;
	int movedCapacity;

	Pair* pairs;
	int pairCount;
	int pairCapacity;
	int* freePairs;
	int freePairCount;
	int freePairCapacity;
	int* changedPairs;
	int changedPairCount;
	int changedPairCapacity;

	// The pair that a Box2D contact belongs to, by the contact's index.
	int* contactPairs;
	int contactPairCapacity;
	// From `Pair.key` to the pair.
	Table pairTable;
	// From the ids of a sensor and its visitor to the pair.
	Table overlapTable;

	ContactEvent* events;
	int eventCount;
	int eventCapacity;
	int touchingCount;
} World;

World* EXPORT( createWorld )( float gravityX, float gravityY )
{
	b2SetAllocator( allocate, release );

	b2WorldDef def = b2DefaultWorldDef();
	def.gravity = (b2Vec2){ gravityX, gravityY };
	b2WorldId id = b2CreateWorld( &def );
	if ( B2_IS_NULL( id ) )
	{
		return NULL;
	}

	World* world = checked( calloc( 1, sizeof( World ) ) );
	world->id = id;
	return world;
}

void EXPORT( destroyWorld )( World* world )
{
	b2DestroyWorld( world->id );
	free( world->bodies );
	free( world->states );
	free( world->moved );
	free( world->pairs );
	free( world->freePairs );
	free( world->changedPairs );
	free( world->contactPairs );
	free( world->pairTable.entries );
	free( world->overlapTable.entries );
	free( world->events );
	free( world );
}

void EXPORT( setGravity )( World* world, float x, float y )
{
	b2Vec2 gravity = b2World_GetGravity( world->id );
	if ( gravity.x == x && gravity.y == y )
	{
		return;
	}

	b2World_SetGravity( world->id, (b2Vec2){ x, y } );

	// Box2D would leave resting bodies asleep, hanging in the air.
	for ( int slot = 0; slot < world->bodyCapacity; ++slot )
	{
		if ( B2_IS_NON_NULL( world->bodies[slot] ) )
		{
			b2Body_SetAwake( world->bodies[slot], true );
		}
	}
}

int EXPORT( getAwakeCount )( World* world )
{
	return b2World_GetAwakeBodyCount( world->id );
}

// Pairs of solid shapes that touch.
int EXPORT( getTouchingCount )( World* world )
{
	return world->touchingCount;
}

// Both arrays can move in memory: the states when a body is created, the events in a step.
BodyState* EXPORT( getBodyStates )( World* world )
{
	return world->states;
}

ContactEvent* EXPORT( getContactEvents )( World* world )
{
	return world->events;
}

// ---------------------------------------------------------------------------------------------
// Bodies

// The C library's functions, compiled into this module, give the same result on every device.
// They are used in place of b2MakeRot and b2Rot_GetAngle, which are fast but off by up to 0.001
// radians, so that a rotation reads back as it was set.
static b2Rot makeRotation( float angle )
{
	return b2NormalizeRot( (b2Rot){ cosf( angle ), sinf( angle ) } );
}

static float getAngle( b2Rot rotation )
{
	return atan2f( rotation.s, rotation.c );
}

static void readVelocity( World* world, int slot )
{
	b2Vec2 velocity = b2Body_GetLinearVelocity( world->bodies[slot] );
	world->states[slot].velocityX = velocity.x;
	world->states[slot].velocityY = velocity.y;
	world->states[slot].angularVelocity = b2Body_GetAngularVelocity( world->bodies[slot] );
}

enum
{
	bodyFixedRotation = 1,
	bodyBullet = 2,
	bodyCanSleep = 4,
};

void EXPORT( createBody )( World* world, int slot, int type, float x, float y, float rotation, int flags,
						   float gravityScale, float linearDamping, float angularDamping )
{
	world->bodies = reserve( world->bodies, &world->bodyCapacity, slot + 1, sizeof( b2BodyId ) );
	world->states = reserve( world->states, &world->stateCapacity, slot + 1, sizeof( BodyState ) );

	b2BodyDef def = b2DefaultBodyDef();
	def.type = (b2BodyType)type;
	def.position = (b2Pos){ x, y };
	def.rotation = makeRotation( rotation );
	def.fixedRotation = ( flags & bodyFixedRotation ) != 0;
	def.isBullet = ( flags & bodyBullet ) != 0;
	def.enableSleep = ( flags & bodyCanSleep ) != 0;
	def.gravityScale = gravityScale;
	def.linearDamping = linearDamping;
	def.angularDamping = angularDamping;
	def.userData = (void*)(intptr_t)slot;

	float angle = getAngle( def.rotation );
	world->bodies[slot] = b2CreateBody( world->id, &def );
	world->states[slot] = (BodyState){ x, y, angle, x, y, angle, 0.0f, 0.0f, 0.0f };
}

// The slot may be used again after two more steps: the next one still reports the end of the
// body's contacts.
void EXPORT( destroyBody )( World* world, int slot )
{
	b2DestroyBody( world->bodies[slot] );
	world->bodies[slot] = b2_nullBodyId;
}

// Call this once all shapes are added. Returns the mass.
float EXPORT( updateMass )( World* world, int slot )
{
	b2Body_UpdateMassFromShapes( world->bodies[slot] );
	return b2Body_GetMass( world->bodies[slot] );
}

enum
{
	teleportX = 1,
	teleportY = 2,
	teleportRotation = 4,
};

// Moves the body at once. `parts` says which of the three numbers to use. The others keep their
// value from before the last step, so a body that is moved along one axis is still drawn moving
// smoothly along the other.
void EXPORT( teleport )( World* world, int slot, int parts, float x, float y, float rotation )
{
	b2BodyId body = world->bodies[slot];
	BodyState* state = world->states + slot;
	b2WorldTransform transform = b2Body_GetTransform( body );
	if ( parts & teleportX )
	{
		transform.p.x = state->x = state->previousX = x;
	}
	if ( parts & teleportY )
	{
		transform.p.y = state->y = state->previousY = y;
	}
	if ( parts & teleportRotation )
	{
		transform.q = makeRotation( rotation );
		state->rotation = state->previousRotation = getAngle( transform.q );
	}

	// Box2D would leave the body asleep in its new place, and what rested on it hanging in the air.
	b2Body_WakeTouching( body );
	b2Body_SetTransform( body, transform.p, transform.q );
	b2Body_SetAwake( body, true );
}

void EXPORT( setVelocity )( World* world, int slot, float x, float y )
{
	b2Body_SetLinearVelocity( world->bodies[slot], (b2Vec2){ x, y } );
	readVelocity( world, slot );
}

void EXPORT( setAngularVelocity )( World* world, int slot, float angularVelocity )
{
	b2Body_SetAngularVelocity( world->bodies[slot], angularVelocity );
	readVelocity( world, slot );
}

void EXPORT( setGravityScale )( World* world, int slot, float gravityScale )
{
	b2BodyId body = world->bodies[slot];
	if ( b2Body_GetGravityScale( body ) != gravityScale )
	{
		b2Body_SetGravityScale( body, gravityScale );
		b2Body_SetAwake( body, true );
	}
}

void EXPORT( applyForce )( World* world, int slot, float x, float y )
{
	b2Body_ApplyForceToCenter( world->bodies[slot], (b2Vec2){ x, y }, true );
}

void EXPORT( applyTorque )( World* world, int slot, float torque )
{
	b2Body_ApplyTorque( world->bodies[slot], torque, true );
}

void EXPORT( applyImpulse )( World* world, int slot, float x, float y )
{
	b2Body_ApplyLinearImpulseToCenter( world->bodies[slot], (b2Vec2){ x, y }, true );
	readVelocity( world, slot );
}

int EXPORT( isAwake )( World* world, int slot )
{
	return b2Body_IsAwake( world->bodies[slot] );
}

void EXPORT( setAwake )( World* world, int slot, int awake )
{
	b2Body_SetAwake( world->bodies[slot], awake != 0 );

	// The bodies that touch it fall asleep with it, which takes the speed of all of them.
	for ( int i = 0; i < world->bodyCapacity; ++i )
	{
		if ( B2_IS_NON_NULL( world->bodies[i] ) )
		{
			readVelocity( world, i );
		}
	}
}

// ---------------------------------------------------------------------------------------------
// Shapes. `defineShape` sets the material and the filter of the shapes that are added next. The
// others return 0 when Box2D refuses the shape. `index` is the shape's number within its body.

static b2ShapeDef shapeDef;

void EXPORT( defineShape )( float density, float friction, float bounce, int isSensor, uint32_t categoryLow,
							uint32_t categoryHigh, uint32_t maskLow, uint32_t maskHigh )
{
	shapeDef = b2DefaultShapeDef();
	shapeDef.density = density;
	shapeDef.material.friction = friction;
	shapeDef.material.restitution = bounce;
	shapeDef.isSensor = isSensor != 0;
	shapeDef.filter.categoryBits = (uint64_t)categoryHigh << 32 | categoryLow;
	shapeDef.filter.maskBits = (uint64_t)maskHigh << 32 | maskLow;
	shapeDef.enableContactEvents = true;
	shapeDef.enableSensorEvents = true;
	shapeDef.updateBodyMass = false;
}

int EXPORT( addCircle )( World* world, int slot, int index, float x, float y, float radius )
{
	shapeDef.userData = (void*)(intptr_t)index;
	b2Circle circle = { { x, y }, radius };
	return B2_IS_NON_NULL( b2CreateCircleShape( world->bodies[slot], &shapeDef, &circle ) );
}

int EXPORT( addBox )( World* world, int slot, int index, float x, float y, float angle, float halfWidth,
					  float halfHeight )
{
	shapeDef.userData = (void*)(intptr_t)index;
	b2Polygon box = b2MakeOffsetBox( halfWidth, halfHeight, (b2Vec2){ x, y }, makeRotation( angle ) );
	return B2_IS_NON_NULL( b2CreatePolygonShape( world->bodies[slot], &shapeDef, &box ) );
}

// `halfLength` is the distance from the center to the center of each round end.
int EXPORT( addCapsule )( World* world, int slot, int index, float x, float y, float angle, float halfLength,
						  float radius )
{
	shapeDef.userData = (void*)(intptr_t)index;
	b2Transform transform = { { x, y }, makeRotation( angle ) };
	b2Capsule capsule = {
		b2TransformPoint( transform, (b2Vec2){ 0.0f, -halfLength } ),
		b2TransformPoint( transform, (b2Vec2){ 0.0f, halfLength } ),
		radius,
	};
	return B2_IS_NON_NULL( b2CreateCapsuleShape( world->bodies[slot], &shapeDef, &capsule ) );
}

static b2Vec2* points;
static int pointCapacity;

// Room for the points of the next polygon or chain, as pairs of floats.
b2Vec2* EXPORT( reservePoints )( int count )
{
	points = reserve( points, &pointCapacity, count, sizeof( b2Vec2 ) );
	return points;
}

int EXPORT( addPolygon )( World* world, int slot, int index, float x, float y, float angle, int pointCount )
{
	b2Hull hull = b2ComputeHull( points, pointCount );
	if ( hull.count == 0 )
	{
		return 0;
	}

	shapeDef.userData = (void*)(intptr_t)index;
	b2Polygon polygon = b2MakeOffsetPolygon( &hull, (b2Vec2){ x, y }, makeRotation( angle ) );
	return B2_IS_NON_NULL( b2CreatePolygonShape( world->bodies[slot], &shapeDef, &polygon ) );
}

// The point that gives an open chain a square corner at its end: one meter into the solid side.
static b2Vec2 makeEndGhost( b2Vec2 end, b2Vec2 from, b2Vec2 to )
{
	return b2Sub( end, b2RightPerp( b2Normalize( b2Sub( to, from ) ) ) );
}

int EXPORT( addChain )( World* world, int slot, int index, float x, float y, float angle, int pointCount,
						int isLoop )
{
	b2Transform transform = { { x, y }, makeRotation( angle ) };
	for ( int i = 0; i < pointCount; ++i )
	{
		points[i] = b2TransformPoint( transform, points[i] );
	}

	b2ChainDef def = b2DefaultChainDef();
	def.userData = (void*)(intptr_t)index;
	def.points = points;
	def.pointCount = pointCount;
	def.ghost1 = makeEndGhost( points[0], points[0], points[1] );
	def.ghost2 = makeEndGhost( points[pointCount - 1], points[pointCount - 2], points[pointCount - 1] );
	def.isLoop = isLoop != 0;
	def.materials = &shapeDef.material;
	def.materialCount = 1;
	def.filter = shapeDef.filter;
	def.enableSensorEvents = true;
	return B2_IS_NON_NULL( b2CreateChain( world->bodies[slot], &def ) );
}

// ---------------------------------------------------------------------------------------------
// Steps

static int findPair( World* world, b2ShapeId shapeA, b2ShapeId shapeB, bool isSensor, b2Vec2 normal )
{
	Key key = {
		(int)(intptr_t)b2Body_GetUserData( b2Shape_GetBody( shapeA ) ),
		(int)(intptr_t)b2Shape_GetUserData( shapeA ),
		(int)(intptr_t)b2Body_GetUserData( b2Shape_GetBody( shapeB ) ),
		(int)(intptr_t)b2Shape_GetUserData( shapeB ),
	};
	if ( key.a > key.c )
	{
		key = (Key){ key.c, key.d, key.a, key.b };
		normal = b2Neg( normal );
	}

	int index = lookUp( &world->pairTable, key );
	if ( index < 0 )
	{
		if ( world->freePairCount > 0 )
		{
			index = world->freePairs[--world->freePairCount];
		}
		else
		{
			index = world->pairCount++;
			world->pairs = reserve( world->pairs, &world->pairCapacity, world->pairCount, sizeof( Pair ) );
		}
		world->pairs[index] = (Pair){ .key = key, .normal = normal, .isSensor = isSensor };
		insert( &world->pairTable, key, index );
	}
	return index;
}

static void changePair( World* world, int index, int delta )
{
	Pair* pair = world->pairs + index;
	pair->count += delta;
	if ( pair->changed == false )
	{
		pair->changed = true;
		world->changedPairs = reserve( world->changedPairs, &world->changedPairCapacity,
									   world->changedPairCount + 1, sizeof( int ) );
		world->changedPairs[world->changedPairCount++] = index;
	}
}

static Key makeOverlapKey( b2ShapeId sensor, b2ShapeId visitor )
{
	return (Key){ sensor.index1, visitor.index1, sensor.generation, visitor.generation };
}

// The shapes in an end event may be gone by now, so ends are looked up by the ids from the begin.
// All ends of a step come before all begins, because an index can be used again within a step.
static void readContacts( World* world )
{
	b2ContactEvents contacts = b2World_GetContactEvents( world->id );
	b2SensorEvents overlaps = b2World_GetSensorEvents( world->id );

	for ( int i = 0; i < contacts.endCount; ++i )
	{
		changePair( world, world->contactPairs[contacts.endEvents[i].contactId.index1], -1 );
	}

	for ( int i = 0; i < overlaps.endCount; ++i )
	{
		Key key = makeOverlapKey( overlaps.endEvents[i].sensorShapeId, overlaps.endEvents[i].visitorShapeId );
		changePair( world, lookUp( &world->overlapTable, key ), -1 );
		erase( &world->overlapTable, key );
	}

	for ( int i = 0; i < contacts.beginCount; ++i )
	{
		b2ContactBeginTouchEvent event = contacts.beginEvents[i];
		b2Vec2 normal = b2Contact_GetData( event.contactId ).manifold.normal;
		int pair = findPair( world, event.shapeIdA, event.shapeIdB, false, normal );
		world->contactPairs = reserve( world->contactPairs, &world->contactPairCapacity,
									   event.contactId.index1 + 1, sizeof( int ) );
		world->contactPairs[event.contactId.index1] = pair;
		changePair( world, pair, 1 );
	}

	for ( int i = 0; i < overlaps.beginCount; ++i )
	{
		b2SensorBeginTouchEvent event = overlaps.beginEvents[i];
		int pair = findPair( world, event.sensorShapeId, event.visitorShapeId, true, b2Vec2_zero );
		insert( &world->overlapTable, makeOverlapKey( event.sensorShapeId, event.visitorShapeId ), pair );
		changePair( world, pair, 1 );
	}
}

static void addEvent( World* world, const Pair* pair, bool began )
{
	world->events = reserve( world->events, &world->eventCapacity, world->eventCount + 1, sizeof( ContactEvent ) );
	b2Vec2 normal = began ? pair->normal : b2Vec2_zero;
	world->events[world->eventCount++] = (ContactEvent){
		.slotA = pair->key.a,
		.shapeA = pair->key.b,
		.slotB = pair->key.c,
		.shapeB = pair->key.d,
		.flags = ( began ? contactBegan : 0 ) | ( pair->isSensor ? contactIsSensor : 0 ),
		.normalX = normal.x,
		.normalY = normal.y,
	};
	if ( pair->isSensor == false )
	{
		world->touchingCount += began ? 1 : -1;
	}
}

// Ends go first: a body that slides from one shape to the next is told of the new one last.
static void writeEvents( World* world )
{
	world->eventCount = 0;

	for ( int i = 0; i < world->changedPairCount; ++i )
	{
		Pair* pair = world->pairs + world->changedPairs[i];
		if ( pair->count == 0 && pair->reported )
		{
			addEvent( world, pair, false );
		}
	}

	for ( int i = 0; i < world->changedPairCount; ++i )
	{
		int index = world->changedPairs[i];
		Pair* pair = world->pairs + index;
		pair->changed = false;
		if ( pair->count == 0 )
		{
			erase( &world->pairTable, pair->key );
			world->freePairs = reserve( world->freePairs, &world->freePairCapacity, world->freePairCount + 1,
										sizeof( int ) );
			world->freePairs[world->freePairCount++] = index;
		}
		else if ( pair->reported == false )
		{
			pair->reported = true;
			addEvent( world, pair, true );
		}
	}

	world->changedPairCount = 0;
}

static void readMovedBodies( World* world )
{
	b2BodyEvents events = b2World_GetBodyEvents( world->id );
	world->moved = reserve( world->moved, &world->movedCapacity, events.moveCount, sizeof( int ) );
	world->movedCount = events.moveCount;

	for ( int i = 0; i < events.moveCount; ++i )
	{
		const b2BodyMoveEvent* event = events.moveEvents + i;
		int slot = (int)(intptr_t)event->userData;
		BodyState* state = world->states + slot;
		state->x = event->transform.p.x;
		state->y = event->transform.p.y;
		state->rotation = getAngle( event->transform.q );
		readVelocity( world, slot );
		world->moved[i] = slot;
	}
}

// Returns the number of contact events.
int EXPORT( step )( World* world, float seconds, int subSteps )
{
	// A body that does not move in this step stands still, so this also settles those that stopped.
	for ( int i = 0; i < world->movedCount; ++i )
	{
		BodyState* state = world->states + world->moved[i];
		state->previousX = state->x;
		state->previousY = state->y;
		state->previousRotation = state->rotation;
	}

	b2World_Step( world->id, seconds, subSteps );

	readMovedBodies( world );
	readContacts( world );
	writeEvents( world );
	return world->eventCount;
}

// ---------------------------------------------------------------------------------------------
// Rays

typedef struct RayHit
{
	int32_t slot, shape;
	float x, y, normalX, normalY;
	// Part of the way to the end of the ray, from 0 to 1.
	float fraction;
} RayHit;

static float onRayHit( b2ShapeId shape, b2Pos point, b2Vec2 normal, float fraction, void* context )
{
	// A negative number goes on as if this shape were not there. The fraction is 0 for a shape that
	// the ray starts in.
	if ( fraction == 0.0f || b2Shape_IsSensor( shape ) )
	{
		return -1.0f;
	}

	*(RayHit*)context = (RayHit){
		.slot = (int)(intptr_t)b2Body_GetUserData( b2Shape_GetBody( shape ) ),
		.shape = (int)(intptr_t)b2Shape_GetUserData( shape ),
		.x = point.x,
		.y = point.y,
		.normalX = normal.x,
		.normalY = normal.y,
		.fraction = fraction,
	};
	return fraction;
}

// The nearest solid shape in one of the categories of the mask, or null.
RayHit* EXPORT( castRay )( World* world, float fromX, float fromY, float deltaX, float deltaY, uint32_t maskLow,
						   uint32_t maskHigh )
{
	static RayHit hit;
	hit.slot = -1;
	b2QueryFilter filter = { .categoryBits = UINT64_MAX, .maskBits = (uint64_t)maskHigh << 32 | maskLow };
	b2World_CastRay( world->id, (b2Pos){ fromX, fromY }, (b2Vec2){ deltaX, deltaY }, filter, onRayHit, &hit );
	return hit.slot < 0 ? NULL : &hit;
}
